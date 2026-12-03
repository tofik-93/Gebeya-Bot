import type { CartLine, Order, OrderEvent, OrderItem, OrderStatus, Shop } from "./db/repo.js";
import { cartTotal } from "./db/repo.js";

export function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function money(cents: number): string {
  const birr = (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${birr} ETB`;
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  pending: "⏳ Waiting for the shop",
  accepted: "✅ Accepted",
  on_the_way: "🚚 On the way",
  rejected: "❌ Rejected",
  done: "🏁 Done",
  cancelled: "🚫 Cancelled",
};

/**
 * Converts SQLite's UTC "YYYY-MM-DD HH:MM:SS" to Addis Ababa time:
 * "4 Dec, 14:05", or "2026-12-04 14:05" when iso is true.
 */
export function addisTime(sqlUtc: string, iso = false): string {
  const local = new Date(Date.parse(`${sqlUtc.replace(" ", "T")}Z`) + 3 * 60 * 60 * 1000);
  if (Number.isNaN(local.getTime())) return sqlUtc;
  if (iso) return local.toISOString().slice(0, 16).replace("T", " ");
  const month = local.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  const hh = String(local.getUTCHours()).padStart(2, "0");
  const mm = String(local.getUTCMinutes()).padStart(2, "0");
  return `${local.getUTCDate()} ${month}, ${hh}:${mm}`;
}

const EVENT_LABEL: Record<OrderStatus, string> = {
  pending: "🛒 Order placed",
  accepted: "✅ Accepted by the shop",
  on_the_way: "🚚 Out for delivery",
  rejected: "❌ Rejected by the shop",
  done: "🏁 Delivered",
  cancelled: "🚫 Cancelled",
};

/** Order details and timeline for the customer (order tracking). */
export function customerOrderText(shopName: string, order: Order, items: OrderItem[], events: OrderEvent[]): string {
  const timeline = events.map((e) => {
    const note = e.note ? `\n    <i>“${esc(e.note)}”</i>` : "";
    return `${EVENT_LABEL[e.status] ?? e.status} — ${addisTime(e.at)}${note}`;
  });
  return [
    `🧾 <b>Order #${order.id}</b> — ${STATUS_LABEL[order.status]}`,
    `🏪 ${esc(shopName)}`,
    "",
    itemsText(items),
    "",
    `<b>Total: ${money(order.total_cents)}</b>`,
    "",
    "<b>Timeline</b>",
    ...timeline,
  ].join("\n");
}

export function mapsLink(lat: number, lng: number): string {
  return `https://maps.google.com/?q=${lat},${lng}`;
}

export function cartText(shop: Shop, lines: CartLine[]): string {
  if (lines.length === 0) return `🛒 <b>Your cart at ${esc(shop.name)}</b>\n\nYour cart is empty.`;
  const rows = lines.map((l) =>
    l.is_available
      ? `• ${l.qty} × ${esc(l.name)} — ${money(l.price_cents * l.qty)}`
      : `• <s>${l.qty} × ${esc(l.name)}</s> — not available, please remove`,
  );
  return [`🛒 <b>Your cart at ${esc(shop.name)}</b>`, "", ...rows, "", `<b>Total: ${money(cartTotal(lines))}</b>`].join(
    "\n",
  );
}

export function deliveryText(d: { lat?: number | null; lng?: number | null; addressText?: string | null }): string {
  const parts: string[] = [];
  if (d.lat != null && d.lng != null) parts.push(`📍 <a href="${mapsLink(d.lat, d.lng)}">Location on map</a>`);
  if (d.addressText) parts.push(`🏠 ${esc(d.addressText)}`);
  return parts.join("\n");
}

export function itemsText(items: { name: string; qty: number; unit_price_cents: number }[]): string {
  return items.map((i) => `• ${i.qty} × ${esc(i.name)} — ${money(i.unit_price_cents * i.qty)}`).join("\n");
}

/** Order card for the shop owner (FR7). */
export function orderCardText(shop: Shop, order: Order, items: OrderItem[]): string {
  return [
    `🧾 <b>Order #${order.id}</b> — ${STATUS_LABEL[order.status]}`,
    `🏪 ${esc(shop.name)}`,
    "",
    itemsText(items),
    "",
    `<b>Total: ${money(order.total_cents)}</b>`,
    "",
    `👤 ${esc(order.customer_name)}`,
    `📞 ${esc(order.phone)}`,
    deliveryText({ lat: order.lat, lng: order.lng, addressText: order.address_text }),
    "",
    `<i>Placed ${addisTime(order.created_at)}</i>`,
  ].join("\n");
}

export function customerName(from: { first_name: string; last_name?: string; username?: string }): string {
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ");
  return from.username ? `${name} (@${from.username})` : name;
}
