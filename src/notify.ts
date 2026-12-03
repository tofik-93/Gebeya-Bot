import { type Api, InlineKeyboard } from "grammy";
import type { Order, Repo, Shop } from "./db/repo.js";
import { esc, money, orderCardText } from "./format.js";
import { orderActionsKb } from "./keyboards.js";

/** FR7: send a new order to the shop owner with items, total, phone and location. */
export async function sendOrderToOwner(api: Api, repo: Repo, shop: Shop, order: Order): Promise<boolean> {
  const items = repo.getOrderItems(order.id);
  try {
    await api.sendMessage(shop.owner_tg_id, `🔔 <b>New order!</b>\n\n${orderCardText(shop, order, items)}`, {
      parse_mode: "HTML",
      reply_markup: orderActionsKb(order),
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

const CUSTOMER_MESSAGES: Partial<Record<Order["status"], string>> = {
  accepted: "✅ Good news! <b>{shop}</b> accepted your order #{id} ({total}). It is being prepared.",
  on_the_way: "🚚 Your order #{id} from <b>{shop}</b> is on the way!",
  rejected: "❌ Sorry, <b>{shop}</b> could not accept your order #{id}. Please try again later or contact the shop.",
  done: "🏁 Your order #{id} from <b>{shop}</b> was delivered. Thank you for shopping with us!",
};

const TRACK_KB = (orderId: number) => new InlineKeyboard().text("📦 Track order", `corder:${orderId}`);

/** FR6: tell the customer when their order is accepted, rejected or done. */
export async function notifyCustomer(api: Api, shop: Shop, order: Order): Promise<void> {
  const template = CUSTOMER_MESSAGES[order.status];
  if (!template) return;
  const text = template
    .replace("{shop}", esc(shop.name))
    .replace("{id}", String(order.id))
    .replace("{total}", money(order.total_cents));
  try {
    await api.sendMessage(order.customer_tg_id, text, { parse_mode: "HTML", reply_markup: TRACK_KB(order.id) });
  } catch (err) {
    console.error(`Could not notify customer about order #${order.id}:`, err);
  }
}

/** Passes the owner's delivery note (for example "about 20 minutes") to the customer. */
export async function sendNoteToCustomer(api: Api, shop: Shop, order: Order, note: string): Promise<void> {
  try {
    await api.sendMessage(
      order.customer_tg_id,
      `💬 <b>${esc(shop.name)}</b> about order #${order.id}:\n${esc(note)}`,
      { parse_mode: "HTML", reply_markup: TRACK_KB(order.id) },
    );
  } catch (err) {
    console.error(`Could not send note for order #${order.id}:`, err);
  }
}

/** Tells the owner that the customer cancelled a pending order. */
export async function notifyOwnerCancelled(api: Api, shop: Shop, order: Order): Promise<void> {
  try {
    await api.sendMessage(
      shop.owner_tg_id,
      `🚫 The customer cancelled order #${order.id} (${money(order.total_cents)}) at <b>${esc(shop.name)}</b>.`,
      { parse_mode: "HTML" },
    );
  } catch (err) {
    console.error(`Could not tell the owner about cancelled order #${order.id}:`, err);
  }
}
