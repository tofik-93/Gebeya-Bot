// Online payment flow. A payment only counts once Chapa's verify API says "success" for the right
// amount: webhooks, the callback and the customer's "I have paid" button just trigger that check.
// A background job re-checks open payments every minute, so payments also work without a public URL.
import type { Api } from "grammy";
import type { Order, Repo } from "../db/repo.js";
import {
  notifyLowStock,
  notifyOperatorsRefund,
  notifyPaymentExpired,
  notifyPaymentFailed,
  notifyPaymentLate,
  notifyPaymentReceived,
  sendOrderToOwner,
} from "../notify.js";
import { sqlUtc } from "../reports.js";
import { type Chapa, newTxRef } from "./chapa.js";

export type ConfirmOutcome = "paid" | "already" | "late" | "duplicate" | "failed" | "pending" | "mismatch" | "unknown";

export interface PaymentServiceOptions {
  api: Api;
  repo: Repo;
  chapa: Chapa;
  botUsername: string;
  /** Public HTTPS base URL of this bot's web server, for Chapa's callback. Optional. */
  publicUrl?: string;
  /** Unpaid online orders are cancelled after this many minutes. */
  timeoutMin: number;
  operatorIds: Iterable<number>;
}

export type PaymentService = ReturnType<typeof createPaymentService>;

/** "Abebe Kebede (@abebe)" → { first: "Abebe", last: "Kebede" } */
function splitName(customerName: string): { first?: string; last?: string } {
  const [first, ...rest] = customerName.replace(/\s*\(@[^)]*\)\s*$/, "").trim().split(/\s+/);
  return { first: first || undefined, last: rest.join(" ") || undefined };
}

export function createPaymentService(o: PaymentServiceOptions) {
  const { api, repo, chapa } = o;
  const operators = [...o.operatorIds];
  const inFlight = new Map<string, Promise<ConfirmOutcome>>();

  /** Creates a Chapa checkout for an order that is awaiting payment; returns the link. */
  async function start(order: Order): Promise<string> {
    const txRef = newTxRef(order.id);
    repo.createPayment(txRef, order.id, order.total_cents);
    const { first, last } = splitName(order.customer_name);
    const { checkoutUrl } = await chapa.initialize({
      txRef,
      amountCents: order.total_cents,
      firstName: first,
      lastName: last,
      phone: order.phone,
      callbackUrl: o.publicUrl ? `${o.publicUrl}/chapa/callback` : undefined,
      returnUrl: `https://t.me/${o.botUsername}`,
    });
    repo.setCheckoutUrl(txRef, checkoutUrl);
    return checkoutUrl;
  }

  /** The link to pay an order: the current one if still open, otherwise a new checkout. */
  async function linkFor(order: Order): Promise<string> {
    const latest = repo.latestPayment(order.id);
    if (latest?.status === "pending" && latest.checkout_url) return latest.checkout_url;
    return start(order);
  }

  async function doConfirm(txRef: string): Promise<ConfirmOutcome> {
    const payment = repo.getPayment(txRef);
    if (!payment) return "unknown";
    if (payment.status === "success") return "already";

    const v = await chapa.verify(txRef);
    if (v.status === "pending") return "pending";
    if (v.status === "failed") {
      if (payment.status === "pending") {
        repo.markPaymentFailed(txRef, v.raw);
        const order = repo.getOrder(payment.order_id)!;
        if (order.status === "awaiting_payment") await notifyPaymentFailed(api, repo, order);
      }
      return "failed";
    }

    // Success: the amount and currency must match what we asked for.
    if (v.amountCents !== payment.amount_cents || (v.currency && v.currency !== payment.currency)) {
      console.error(
        `Payment ${txRef}: amount/currency mismatch (expected ${payment.amount_cents} ${payment.currency}, got ${v.amountCents} ${v.currency})`,
      );
      // Not accepted as payment. Stop re-checking it and ask the operators to look at it and refund it.
      repo.markPaymentFailed(txRef, v.raw);
      const order = repo.getOrder(payment.order_id)!;
      await notifyOperatorsRefund(api, repo, operators, repo.getShop(order.shop_id)!, order, v.reference ?? txRef);
      return "mismatch";
    }

    const result = repo.markPaid(txRef, v.reference ?? null, v.raw);
    if (!result) return "unknown";
    const shop = repo.getShop(result.order.shop_id)!;
    switch (result.kind) {
      case "paid":
        await notifyPaymentReceived(api, repo, shop, result.order);
        await sendOrderToOwner(api, repo, shop, result.order);
        await notifyLowStock(api, repo, shop, repo.lowStockInOrder(result.order.id));
        break;
      case "late":
        await notifyPaymentLate(api, repo, result.order);
        await notifyOperatorsRefund(api, repo, operators, shop, result.order, v.reference ?? txRef);
        break;
      case "duplicate":
        await notifyOperatorsRefund(api, repo, operators, shop, result.order, v.reference ?? txRef);
        break;
    }
    return result.kind;
  }

  /** Asks Chapa about a payment and acts on the answer. Concurrent calls for one tx_ref share one check. */
  function confirm(txRef: string): Promise<ConfirmOutcome> {
    const running = inFlight.get(txRef);
    if (running) return running;
    const p = doConfirm(txRef).finally(() => inFlight.delete(txRef));
    inFlight.set(txRef, p);
    return p;
  }

  /** The customer's "I have paid" button. */
  async function checkOrder(orderId: number): Promise<ConfirmOutcome> {
    const latest = repo.latestPayment(orderId);
    return latest ? confirm(latest.tx_ref) : "unknown";
  }

  /** Re-checks open payments, then cancels orders that stayed unpaid too long. */
  async function runJobs(now = Date.now()): Promise<void> {
    for (const p of repo.listPendingPayments()) {
      await confirm(p.tx_ref).catch((err) => console.error(`Payment check ${p.tx_ref} failed:`, err));
    }
    const cutoff = sqlUtc(now - o.timeoutMin * 60_000);
    for (const order of repo.listExpiredAwaiting(cutoff)) {
      const cancelled = repo.transitionOrder(order.id, "cancelled", null);
      if (cancelled) await notifyPaymentExpired(api, repo, cancelled, o.timeoutMin);
    }
  }

  /** Starts the once-a-minute job. Returns a function that stops it. */
  function startJobs(intervalMs = 60_000): () => void {
    let running = false;
    const timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await runJobs();
      } catch (err) {
        console.error("Payment job failed:", err);
      } finally {
        running = false;
      }
    }, intervalMs);
    return () => clearInterval(timer);
  }

  return { start, linkFor, confirm, checkOrder, runJobs, startJobs, timeoutMin: o.timeoutMin };
}
