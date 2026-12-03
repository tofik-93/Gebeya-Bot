import type { CartLine, Order, OrderItem, OrderStatus, Shop } from "./db/repo.js";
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
  rejected: "❌ Rejected",
  done: "🏁 Done",
  cancelled: "🚫 Cancelled",
};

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
    `<i>Placed ${order.created_at} UTC</i>`,
  ].join("\n");
}

export function customerName(from: { first_name: string; last_name?: string; username?: string }): string {
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ");
  return from.username ? `${name} (@${from.username})` : name;
}
