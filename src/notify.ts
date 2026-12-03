// Messages to someone other than the person pressing the button. Each is written in the recipient's language.
import type { Api } from "grammy";
import type { Order, Product, Repo, Shop } from "./db/repo.js";
import { esc, money, orderCardText } from "./format.js";
import { type Key, translator } from "./i18n/index.js";
import { orderActionsKb, payRetryKb, trackKb } from "./keyboards.js";

/** FR7: send a new order to the shop owner with items, total, phone and location. */
export async function sendOrderToOwner(api: Api, repo: Repo, shop: Shop, order: Order): Promise<boolean> {
  const t = translator(repo.langOf(shop.owner_tg_id));
  const items = repo.getOrderItems(order.id);
  try {
    const title = t(order.payment_status === "paid" ? "new_order_paid" : "new_order");
    await api.sendMessage(shop.owner_tg_id, `${title}\n\n${orderCardText(t, shop, order, items)}`, {
      parse_mode: "HTML",
      reply_markup: orderActionsKb(t, order),
      link_preview_options: { is_disabled: true },
    });
    if (order.lat != null && order.lng != null) {
      await api.sendLocation(shop.owner_tg_id, order.lat, order.lng);
    }
    return true;
  } catch (err) {
    console.error(`Could not notify owner of shop #${shop.id} about order #${order.id}:`, err);
    return false;
  }
}

const CUSTOMER_MESSAGES: Partial<Record<Order["status"], Key>> = {
  accepted: "notify_accepted",
  on_the_way: "notify_on_the_way",
  rejected: "notify_rejected",
  done: "notify_done",
};

/** FR6: tell the customer when their order is accepted, on the way, rejected or delivered. */
export async function notifyCustomer(api: Api, repo: Repo, shop: Shop, order: Order): Promise<void> {
  // A rejected order that was paid online: the customer is told the money will come back.
  const key = order.status === "rejected" && order.payment_status === "refund_due" ? "notify_rejected_refund" : CUSTOMER_MESSAGES[order.status];
  if (!key) return;
  const t = translator(repo.langOf(order.customer_tg_id));
  const text = t(key, { shop: esc(shop.name), id: order.id, total: money(order.total_cents, t.lang) });
  try {
    await api.sendMessage(order.customer_tg_id, text, { parse_mode: "HTML", reply_markup: trackKb(t, order.id) });
  } catch (err) {
    console.error(`Could not notify customer about order #${order.id}:`, err);
  }
}

/** Passes the owner's delivery note (for example "about 20 minutes") to the customer. */
export async function sendNoteToCustomer(api: Api, repo: Repo, shop: Shop, order: Order, note: string): Promise<void> {
  const t = translator(repo.langOf(order.customer_tg_id));
  try {
    await api.sendMessage(order.customer_tg_id, t("note_from_shop", { shop: esc(shop.name), id: order.id, note: esc(note) }), {
      parse_mode: "HTML",
      reply_markup: trackKb(t, order.id),
    });
  } catch (err) {
    console.error(`Could not send note for order #${order.id}:`, err);
  }
}

/** Warns the owner that products are running low or sold out after an order. */
export async function notifyLowStock(api: Api, repo: Repo, shop: Shop, products: Product[]): Promise<void> {
  if (products.length === 0) return;
  const t = translator(repo.langOf(shop.owner_tg_id));
  const lines = products.map((p) =>
    p.stock === 0 ? t("low_stock_sold_out", { name: esc(p.name) }) : t("low_stock_left", { name: esc(p.name), n: p.stock ?? 0 }),
  );
  try {
    await api.sendMessage(
      shop.owner_tg_id,
      `${t("low_stock_title", { shop: esc(shop.name) })}\n\n${lines.join("\n")}\n\n${t("low_stock_hint")}`,
      { parse_mode: "HTML" },
    );
  } catch (err) {
    console.error(`Could not send low-stock alert for shop #${shop.id}:`, err);
  }
}

/** Tells the owner that the customer cancelled a pending order. */
export async function notifyOwnerCancelled(api: Api, repo: Repo, shop: Shop, order: Order): Promise<void> {
  const t = translator(repo.langOf(shop.owner_tg_id));
  try {
    await api.sendMessage(
      shop.owner_tg_id,
      t("owner_cancelled", { id: order.id, total: money(order.total_cents, t.lang), shop: esc(shop.name) }),
      { parse_mode: "HTML" },
    );
  } catch (err) {
    console.error(`Could not tell the owner about cancelled order #${order.id}:`, err);
  }
}

// ---------- online payment ----------

/** Tells the customer their payment arrived and the order went to the shop. */
export async function notifyPaymentReceived(api: Api, repo: Repo, shop: Shop, order: Order): Promise<void> {
  const t = translator(repo.langOf(order.customer_tg_id));
  try {
    await api.sendMessage(
      order.customer_tg_id,
      t("pay_received", { id: order.id, total: money(order.total_cents, t.lang), shop: esc(shop.name) }),
      { parse_mode: "HTML", reply_markup: trackKb(t, order.id) },
    );
  } catch (err) {
    console.error(`Could not confirm payment of order #${order.id} to the customer:`, err);
  }
}

export async function notifyPaymentFailed(api: Api, repo: Repo, order: Order): Promise<void> {
  const t = translator(repo.langOf(order.customer_tg_id));
  try {
    await api.sendMessage(order.customer_tg_id, t("pay_failed", { id: order.id }), {
      reply_markup: payRetryKb(t, order.id),
    });
  } catch (err) {
    console.error(`Could not report failed payment of order #${order.id}:`, err);
  }
}

export async function notifyPaymentExpired(api: Api, repo: Repo, order: Order, minutes: number): Promise<void> {
  const t = translator(repo.langOf(order.customer_tg_id));
  try {
    await api.sendMessage(order.customer_tg_id, t("pay_expired", { id: order.id, min: minutes }));
  } catch (err) {
    console.error(`Could not report expired order #${order.id}:`, err);
  }
}

export async function notifyPaymentLate(api: Api, repo: Repo, order: Order): Promise<void> {
  const t = translator(repo.langOf(order.customer_tg_id));
  try {
    await api.sendMessage(order.customer_tg_id, t("pay_late_refund", { id: order.id }));
  } catch (err) {
    console.error(`Could not report late payment of order #${order.id}:`, err);
  }
}

/** Asks every operator to refund an online payment in the Chapa dashboard. */
export async function notifyOperatorsRefund(
  api: Api,
  repo: Repo,
  operatorIds: Iterable<number>,
  shop: Shop,
  order: Order,
  chapaRef: string,
): Promise<void> {
  for (const opId of operatorIds) {
    const t = translator(repo.langOf(opId));
    const text = t("refund_alert_op", {
      id: order.id,
      shop: esc(shop.name),
      total: money(order.total_cents, t.lang),
      ref: esc(chapaRef),
      name: esc(order.customer_name),
      phone: esc(order.phone),
    });
    await api.sendMessage(opId, text, { parse_mode: "HTML" }).catch((err) => {
      console.error(`Could not send refund alert for order #${order.id} to operator ${opId}:`, err);
    });
  }
}

export async function notifyRefunded(api: Api, repo: Repo, order: Order): Promise<void> {
  const t = translator(repo.langOf(order.customer_tg_id));
  try {
    await api.sendMessage(order.customer_tg_id, t("notify_refunded", { id: order.id, total: money(order.total_cents, t.lang) }));
  } catch (err) {
    console.error(`Could not tell the customer about the refund of order #${order.id}:`, err);
  }
}

// ---------- customer credit ----------
async function toCustomer(api: Api, customerId: number, text: string, what: string): Promise<void> {
  try {
    await api.sendMessage(customerId, text, { parse_mode: "HTML" });
  } catch (err) {
    console.error(`Could not send ${what} to customer ${customerId}:`, err);
  }
}

export async function notifyCreditGranted(api: Api, repo: Repo, shop: Shop, customerId: number, limitCents: number) {
  const t = translator(repo.langOf(customerId));
  await toCustomer(api, customerId, t("notify_credit_granted", { shop: esc(shop.name), limit: money(limitCents, t.lang) }), "credit grant");
}

export async function notifyCreditPayment(api: Api, repo: Repo, shop: Shop, customerId: number, amountCents: number) {
  const t = translator(repo.langOf(customerId));
  const balance = money(repo.creditBalance(shop.id, customerId), t.lang);
  const text = t("notify_credit_payment", { shop: esc(shop.name), amount: money(amountCents, t.lang), balance });
  await toCustomer(api, customerId, text, "credit payment");
}

/** After the shop accepts a credit order: what was added and what the customer now owes. */
export async function notifyCreditCharged(api: Api, repo: Repo, shop: Shop, order: Order) {
  const t = translator(repo.langOf(order.customer_tg_id));
  const text = t("notify_credit_charged", {
    id: order.id,
    total: money(order.total_cents, t.lang),
    shop: esc(shop.name),
    balance: money(repo.creditBalance(shop.id, order.customer_tg_id), t.lang),
  });
  await toCustomer(api, order.customer_tg_id, text, "credit charge");
}
