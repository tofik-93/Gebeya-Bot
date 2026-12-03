import { createHmac } from "node:crypto";
import type { Api } from "grammy";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { createRepo, type Repo } from "../src/db/repo.js";
import {
  type Chapa,
  chapaPhone,
  createChapa,
  newTxRef,
  toCents,
  validWebhookSignature,
  type VerifyResult,
} from "../src/payments/chapa.js";
import { createPaymentService } from "../src/payments/service.js";
import { extractTxRef } from "../src/server.js";

const OWNER = 2002;
const CUSTOMER = 1001;
const OPERATOR = 3003;

// ---------- fakes ----------
interface Sent {
  to: number;
  text: string;
}
function fakeApi() {
  const sent: Sent[] = [];
  const api = {
    sendMessage: async (to: number, text: string) => {
      sent.push({ to, text });
      return {};
    },
    sendLocation: async () => ({}),
  } as unknown as Api;
  return { api, sent };
}

function fakeChapa() {
  const answers = new Map<string, VerifyResult>();
  const initialized: string[] = [];
  const chapa: Chapa = {
    async initialize(req) {
      initialized.push(req.txRef);
      return { checkoutUrl: `https://checkout.chapa.co/checkout/payment/${req.txRef}` };
    },
    async verify(txRef) {
      return answers.get(txRef) ?? { status: "pending", raw: "{}" };
    },
  };
  return { chapa, answers, initialized };
}

let repo: Repo;
beforeEach(() => {
  repo = createRepo(openDb(":memory:"));
});

function onlineOrder(stock: number | null = null) {
  const shop = repo.createShop("Shop", OWNER);
  const p = repo.addProduct(shop.id, "Coffee", 6000);
  repo.setProductStock(p.id, stock);
  repo.changeQty(CUSTOMER, repo.getProduct(p.id)!, 2);
  const order = repo.placeOrder({
    shopId: shop.id,
    customerId: CUSTOMER,
    customerName: "Abebe Kebede (@abebe)",
    phone: "+251911223344",
    addressText: "Bole, near Edna Mall",
    paymentMethod: "chapa",
  });
  return { shop, order, productId: p.id };
}

function service() {
  const { api, sent } = fakeApi();
  const fc = fakeChapa();
  const pay = createPaymentService({
    api,
    repo,
    chapa: fc.chapa,
    botUsername: "gebeya_online_shop_bot",
    timeoutMin: 30,
    operatorIds: [OPERATOR],
  });
  return { pay, sent, ...fc };
}

const success = (amountCents: number, currency = "ETB"): VerifyResult => ({
  status: "success",
  amountCents,
  currency,
  reference: "APref123",
  raw: '{"status":"success"}',
});

// ---------- helpers ----------
describe("Chapa helpers", () => {
  it("formats phone numbers the way Chapa wants", () => {
    expect(chapaPhone("+251911223344")).toBe("0911223344");
    expect(chapaPhone("0711223344")).toBe("0711223344");
    expect(chapaPhone("+1 555 123 4567")).toBeUndefined();
  });

  it("reads amounts as numbers or strings", () => {
    expect(toCents(100)).toBe(10000);
    expect(toCents("400.00")).toBe(40000);
    expect(toCents("12.345")).toBe(1235);
    expect(toCents(null)).toBeUndefined();
  });

  it("makes unique, safe transaction references", () => {
    const a = newTxRef(12);
    expect(a).toMatch(/^gebeya-12-[0-9a-f]{10}$/);
    expect(newTxRef(12)).not.toBe(a);
  });

  it("checks webhook signatures", () => {
    const secret = "my-hash";
    const body = '{"event":"charge.success","tx_ref":"gebeya-1-abc"}';
    const sign = (d: string) => createHmac("sha256", secret).update(d).digest("hex");
    expect(validWebhookSignature(secret, body, { "x-chapa-signature": sign(body) })).toBe(true);
    expect(validWebhookSignature(secret, body, { "chapa-signature": sign(secret) })).toBe(true);
    expect(validWebhookSignature(secret, body, { "x-chapa-signature": sign("other") })).toBe(false);
    expect(validWebhookSignature(secret, body, {})).toBe(false);
  });

  it("finds the tx_ref in webhooks and callbacks", () => {
    const none = new URLSearchParams();
    expect(extractTxRef('{"tx_ref":"gebeya-1-abc"}', none)).toBe("gebeya-1-abc");
    expect(extractTxRef('{"trx_ref":"gebeya-2-abc","status":"success"}', none)).toBe("gebeya-2-abc");
    expect(extractTxRef("", new URLSearchParams("trx_ref=gebeya-3-abc&status=success"))).toBe("gebeya-3-abc");
    expect(extractTxRef('{"tx_ref":"bad ref; drop"}', none)).toBeUndefined();
    expect(extractTxRef("not json", none)).toBeUndefined();
  });
});

describe("Chapa HTTP client", () => {
  it("initializes with the right request and returns the checkout link", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ status: "success", data: { checkout_url: "https://checkout.chapa.co/x" } }));
    }) as unknown as typeof fetch;
    const chapa = createChapa("CHASECK_TEST-abc", fetchImpl);
    const r = await chapa.initialize({ txRef: "gebeya-1-a", amountCents: 12050, phone: "+251911223344", firstName: "Abebe" });
    expect(r.checkoutUrl).toBe("https://checkout.chapa.co/x");
    expect(seen!.url).toBe("https://api.chapa.co/v1/transaction/initialize");
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe("Bearer CHASECK_TEST-abc");
    expect(JSON.parse(seen!.init.body as string)).toEqual({
      amount: "120.50",
      currency: "ETB",
      tx_ref: "gebeya-1-a",
      first_name: "Abebe",
      phone_number: "0911223344",
    });
  });

  it("reports initialize errors", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ status: "failed", message: "Invalid API Key" }), { status: 401 })) as unknown as typeof fetch;
    await expect(createChapa("bad", fetchImpl).initialize({ txRef: "t", amountCents: 100 })).rejects.toThrow(/Invalid API Key/);
  });

  it("reads verify answers", async () => {
    const answer = (status: number, body: unknown) =>
      createChapa("k", (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch);
    const ok = await answer(200, {
      status: "success",
      data: { status: "success", amount: 120.5, currency: "ETB", reference: "APx", tx_ref: "t" },
    }).verify("t");
    expect(ok).toMatchObject({ status: "success", amountCents: 12050, currency: "ETB", reference: "APx" });
    expect((await answer(404, { message: "Payment not paid yet" }).verify("t")).status).toBe("pending");
    expect((await answer(200, { data: { status: "failed" } }).verify("t")).status).toBe("failed");
  });
});

// ---------- the payment flow ----------
describe("online payment flow", () => {
  it("keeps an unpaid order away from the shop", () => {
    const { shop, order } = onlineOrder();
    expect(order).toMatchObject({ status: "awaiting_payment", payment_method: "chapa", payment_status: "pending" });
    expect(repo.listActiveOrders(shop.id)).toHaveLength(0);
  });

  it("sends the order to the shop once Chapa confirms the payment", async () => {
    const { shop, order } = onlineOrder();
    const { pay, sent, answers } = service();
    const url = await pay.start(order);
    const txRef = repo.latestPayment(order.id)!.tx_ref;
    expect(url).toContain(txRef);

    expect(await pay.confirm(txRef)).toBe("pending"); // not paid yet
    answers.set(txRef, success(12000));
    expect(await pay.confirm(txRef)).toBe("paid");

    const paid = repo.getOrder(order.id)!;
    expect(paid).toMatchObject({ status: "pending", payment_status: "paid" });
    expect(repo.listActiveOrders(shop.id)).toHaveLength(1);
    expect(repo.getPayment(txRef)).toMatchObject({ status: "success", chapa_reference: "APref123" });
    expect(sent.find((m) => m.to === OWNER)?.text).toContain("PAID");
    expect(sent.find((m) => m.to === CUSTOMER)?.text).toContain("Payment received");

    // A second webhook for the same payment changes nothing.
    expect(await pay.confirm(txRef)).toBe("already");
    expect(sent.filter((m) => m.to === OWNER)).toHaveLength(1);
  });

  it("shares one check between simultaneous triggers", async () => {
    const { order } = onlineOrder();
    const { pay, sent, answers } = service();
    await pay.start(order);
    const txRef = repo.latestPayment(order.id)!.tx_ref;
    answers.set(txRef, success(12000));
    const results = await Promise.all([pay.confirm(txRef), pay.confirm(txRef), pay.checkOrder(order.id)]);
    expect(results.filter((r) => r === "paid")).toHaveLength(3); // same promise
    expect(sent.filter((m) => m.to === OWNER)).toHaveLength(1);
  });

  it("refuses a payment for the wrong amount", async () => {
    const { order } = onlineOrder();
    const { pay, sent, answers } = service();
    await pay.start(order);
    const txRef = repo.latestPayment(order.id)!.tx_ref;
    answers.set(txRef, success(100));
    expect(await pay.confirm(txRef)).toBe("mismatch");
    expect(repo.getOrder(order.id)!.status).toBe("awaiting_payment");
    expect(repo.getPayment(txRef)!.status).toBe("failed");
    expect(sent.some((m) => m.to === OPERATOR)).toBe(true);
  });

  it("tells the customer when a payment fails, and lets them pay again with a new link", async () => {
    const { order } = onlineOrder();
    const { pay, sent, answers } = service();
    await pay.start(order);
    const first = repo.latestPayment(order.id)!.tx_ref;
    answers.set(first, { status: "failed", raw: "{}" });
    expect(await pay.confirm(first)).toBe("failed");
    expect(sent.find((m) => m.to === CUSTOMER)?.text).toContain("did not go through");

    await pay.linkFor(order);
    const second = repo.latestPayment(order.id)!.tx_ref;
    expect(second).not.toBe(first);
    answers.set(second, success(12000));
    expect(await pay.confirm(second)).toBe("paid");
  });

  it("reuses the open link instead of creating a new payment", async () => {
    const { order } = onlineOrder();
    const { pay, initialized } = service();
    const a = await pay.linkFor(order);
    const b = await pay.linkFor(order);
    expect(a).toBe(b);
    expect(initialized).toHaveLength(1);
  });

  it("cancels unpaid orders after the time limit and gives the stock back", async () => {
    const { order, productId } = onlineOrder(5);
    const { pay, sent } = service();
    await pay.start(order);
    expect(repo.getProduct(productId)!.stock).toBe(3);

    await pay.runJobs(Date.now()); // still within 30 minutes
    expect(repo.getOrder(order.id)!.status).toBe("awaiting_payment");

    await pay.runJobs(Date.now() + 31 * 60_000);
    expect(repo.getOrder(order.id)).toMatchObject({ status: "cancelled", payment_status: "failed" });
    expect(repo.getProduct(productId)!.stock).toBe(5);
    expect(sent.find((m) => m.to === CUSTOMER)?.text).toContain("was cancelled");
  });

  it("confirms a payment found by the background check", async () => {
    const { order } = onlineOrder();
    const { pay, answers } = service();
    await pay.start(order);
    answers.set(repo.latestPayment(order.id)!.tx_ref, success(12000));
    await pay.runJobs();
    expect(repo.getOrder(order.id)!.payment_status).toBe("paid");
  });

  it("marks a payment that arrives after cancellation for refund", async () => {
    const { order } = onlineOrder();
    const { pay, sent, answers } = service();
    await pay.start(order);
    const txRef = repo.latestPayment(order.id)!.tx_ref;
    repo.transitionOrder(order.id, "cancelled", CUSTOMER);

    answers.set(txRef, success(12000));
    expect(await pay.confirm(txRef)).toBe("late");
    expect(repo.getOrder(order.id)!.payment_status).toBe("refund_due");
    expect(repo.listRefundsDue().map((o) => o.id)).toEqual([order.id]);
    expect(sent.some((m) => m.to === OPERATOR && m.text.includes("Refund due"))).toBe(true);

    expect(repo.markRefunded(order.id)!.payment_status).toBe("refunded");
    expect(repo.listRefundsDue()).toHaveLength(0);
    expect(repo.markRefunded(order.id)).toBeUndefined(); // only once
  });

  it("marks a paid order for refund when the shop rejects it or the customer cancels", async () => {
    const { pay, answers } = service();
    for (const [to, by] of [["rejected", OWNER], ["cancelled", CUSTOMER]] as const) {
      const { order } = onlineOrder();
      await pay.start(order);
      answers.set(repo.latestPayment(order.id)!.tx_ref, success(12000));
      await pay.checkOrder(order.id);
      expect(repo.transitionOrder(order.id, to, by)!.payment_status).toBe("refund_due");
    }
  });

  it("leaves cash orders as before", () => {
    const shop = repo.createShop("Shop", OWNER);
    const p = repo.addProduct(shop.id, "Tea", 1000);
    repo.changeQty(CUSTOMER, p, 1);
    const order = repo.placeOrder({ shopId: shop.id, customerId: CUSTOMER, customerName: "C", phone: "0911223344", addressText: "Piassa" });
    expect(order).toMatchObject({ status: "pending", payment_method: "cash", payment_status: "unpaid" });
    expect(repo.transitionOrder(order.id, "rejected", OWNER)!.payment_status).toBe("unpaid");
  });

  it("gives the cart back when a payment cannot start", () => {
    const { shop, order } = onlineOrder();
    repo.transitionOrder(order.id, "cancelled", CUSTOMER);
    repo.restoreCart(order.id);
    expect(repo.getCart(CUSTOMER, shop.id).map((l) => l.qty)).toEqual([2]);
  });
});
