import type { CartLine, Order, OrderEvent, OrderItem, OrderStatus, Shop } from "./db/repo.js";
import { cartTotal, overStock } from "./db/repo.js";
import { type Key, type Lang, LOCALE, type T } from "./i18n/index.js";

export function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function money(cents: number, lang: Lang = "en"): string {
  const birr = (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return lang === "am" ? `${birr} ብር` : `${birr} ETB`;
}

export function statusLabel(t: T, status: OrderStatus): string {
  return t(`status_${status}` as Key);
}

function eventLabel(t: T, status: OrderStatus): string {
  return t(`event_${status}` as Key);
}

/** How the order is paid, for the order card and the customer's order view. */
export function paymentLabel(t: T, order: Order): string {
  if (order.payment_method === "cash") return t("payment_cash");
  if (order.payment_method === "credit") return t("payment_credit");
  return t(`payment_${order.payment_status}` as Key);
}

const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;

function toAddis(sqlUtc: string): Date | undefined {
  const d = new Date(Date.parse(`${sqlUtc.replace(" ", "T")}Z`) + ADDIS_OFFSET_MS);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** SQLite's UTC "YYYY-MM-DD HH:MM:SS" as Addis Ababa time: "4 Dec, 14:05" (month in the user's language). */
export function addisTime(sqlUtc: string, lang: Lang = "en"): string {
  const local = toAddis(sqlUtc);
  if (!local) return sqlUtc;
  const month = local.toLocaleString(LOCALE[lang], { month: "short", timeZone: "UTC" });
  const hh = String(local.getUTCHours()).padStart(2, "0");
  const mm = String(local.getUTCMinutes()).padStart(2, "0");
  return lang === "am" ? `${month} ${local.getUTCDate()}፣ ${hh}:${mm}` : `${local.getUTCDate()} ${month}, ${hh}:${mm}`;
}

/** SQLite's UTC time as Addis Ababa time in a sortable form: "2026-12-04 14:05" (for CSV). */
export function addisIso(sqlUtc: string): string {
  const local = toAddis(sqlUtc);
  return local ? local.toISOString().slice(0, 16).replace("T", " ") : sqlUtc;
}

export function mapsLink(lat: number, lng: number): string {
  return `https://maps.google.com/?q=${lat},${lng}`;
}

export function itemsText(t: T, items: { name: string; qty: number; unit_price_cents: number }[]): string {
  return items.map((i) => `• ${i.qty} × ${esc(i.name)} — ${money(i.unit_price_cents * i.qty, t.lang)}`).join("\n");
}

export function deliveryText(
  t: T,
  d: { lat?: number | null; lng?: number | null; addressText?: string | null },
): string {
  const parts: string[] = [];
  if (d.lat != null && d.lng != null) parts.push(`📍 <a href="${mapsLink(d.lat, d.lng)}">${t("location_on_map")}</a>`);
  if (d.addressText) parts.push(`🏠 ${esc(d.addressText)}`);
  return parts.join("\n");
}

export function cartText(t: T, shop: Shop, lines: CartLine[]): string {
  const title = t("cart_title", { shop: esc(shop.name) });
  if (lines.length === 0) return `${title}\n\n${t("err_cart_empty")}`;
  const rows = lines.map((l) => {
    if (!l.is_available) return `• <s>${l.qty} × ${esc(l.name)}</s> — ${t("cart_line_unavailable")}`;
    const line = `• ${l.qty} × ${esc(l.name)} — ${money(l.price_cents * l.qty, t.lang)}`;
    return overStock(l) ? `${line}\n   ${t("cart_line_over", { stock: l.stock ?? 0 })}` : line;
  });
  return [title, "", ...rows, "", t("total", { total: money(cartTotal(lines), t.lang) })].join("\n");
}

/** Order details and timeline for the customer (order tracking). */
export function customerOrderText(t: T, shopName: string, order: Order, items: OrderItem[], events: OrderEvent[]): string {
  const timeline = events.map((e, i) => {
    const note = e.note ? `\n    <i>“${esc(e.note)}”</i>` : "";
    // For online orders, reaching "pending" means the payment arrived.
    const paid = e.status === "pending" && events[i - 1]?.status === "awaiting_payment";
    return `${paid ? t("event_paid") : eventLabel(t, e.status)} — ${addisTime(e.at, t.lang)}${note}`;
  });
  return [
    t("order_title", { id: order.id, status: statusLabel(t, order.status) }),
    `🏪 ${esc(shopName)}`,
    "",
    itemsText(t, items),
    "",
    t("total", { total: money(order.total_cents, t.lang) }),
    paymentLabel(t, order),
    "",
    t("timeline"),
    ...timeline,
  ].join("\n");
}

/** Order card for the shop owner (FR7). */
export function orderCardText(t: T, shop: Shop, order: Order, items: OrderItem[]): string {
  return [
    t("order_title", { id: order.id, status: statusLabel(t, order.status) }),
    `🏪 ${esc(shop.name)}`,
    "",
    itemsText(t, items),
    "",
    t("total", { total: money(order.total_cents, t.lang) }),
    paymentLabel(t, order),
    "",
    t("card_customer", { name: esc(order.customer_name) }),
    t("card_phone", { phone: esc(order.phone) }),
    deliveryText(t, { lat: order.lat, lng: order.lng, addressText: order.address_text }),
    "",
    t("placed_at", { time: addisTime(order.created_at, t.lang) }),
  ].join("\n");
}

export function customerName(from: { first_name: string; last_name?: string; username?: string }): string {
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ");
  return from.username ? `${name} (@${from.username})` : name;
}
