import { InlineKeyboard, Keyboard } from "grammy";
import {
  type CartLine,
  type CreditAccountView,
  FEW_LEFT,
  type Order,
  type OrderWithShop,
  type Product,
  type Shop,
  type ShopCustomer,
} from "./db/repo.js";
import type { CategoryCount } from "./catalog.js";
import { dayName, isOpenAt, WEEK } from "./hours.js";
import { money, statusLabel } from "./format.js";
import { LANG_NAMES, LANGS, type T, tr } from "./i18n/index.js";
import { PERIODS, type Period, periodLabel } from "./reports.js";

/** The reply-keyboard cancel button, in any language (the user may switch language mid-checkout). */
export function isCancelText(text: string): boolean {
  return LANGS.some((lang) => tr(lang, "btn_cancel") === text);
}

export function languageKb(): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const lang of LANGS) kb.text(LANG_NAMES[lang], `lang:${lang}`);
  return kb;
}

// ---------- customer ----------
export function shopListKb(t: T, shops: Shop[], now = Date.now()): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const s of shops) {
    const closed = isOpenAt(s, now) ? "" : t("shop_list_closed_now");
    kb.text(`🏪 ${s.name}${closed}`, `shop:${s.id}`).row();
  }
  return kb;
}

export function shopMenuKb(t: T, cartCount: number): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("btn_products"), "products")
    .text(t("btn_cart", { n: cartCount }), "cart")
    .row()
    .text(t("btn_my_orders"), "myorders")
    .text(t("btn_other_shops"), "shoplist");
}

/** Where the buttons under a product list lead: back to the categories, and a search button. */
export interface ListNav {
  /** A back button to the product overview, labelled "Categories" or "Products". */
  back?: "categories" | "products";
  /** Show "🔍 Search" (or "Search again" under results). */
  search?: "search" | "again";
}

export function productsKb(t: T, products: Product[], cartCount: number, nav: ListNav = {}): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const p of products) {
    const few = p.stock !== null && p.stock <= FEW_LEFT ? t("few_left", { n: p.stock }) : "";
    kb.text(`➕ ${p.name} — ${money(p.price_cents, t.lang)}${few}`, `add:${p.id}`);
    if (p.photo_file_id) kb.text("🖼", `pic:${p.id}`);
    kb.row();
  }
  if (nav.search) kb.text(t(nav.search === "again" ? "btn_search_again" : "btn_search"), "search");
  if (nav.back) kb.text(t(nav.back === "categories" ? "btn_categories" : "btn_back_products"), "products");
  if (nav.search || nav.back) kb.row();
  return kb.text(t("btn_cart", { n: cartCount }), "cart").text(t("btn_menu"), "menu");
}

/** The category overview. Buttons carry the category's index in the list saved in the session. */
export function categoriesKb(t: T, categories: CategoryCount[], otherCount: number, cartCount: number): InlineKeyboard {
  const kb = new InlineKeyboard();
  categories.forEach((c, i) => {
    kb.text(`🏷 ${c.name} (${c.count})`, `cat:${i}`);
    if (i % 2 === 1) kb.row();
  });
  if (categories.length % 2 === 1) kb.row();
  if (otherCount > 0) kb.text(t("btn_other_category", { n: otherCount }), "cat:other").row();
  return kb
    .text(t("btn_all_products"), "cat:all")
    .text(t("btn_search"), "search")
    .row()
    .text(t("btn_cart", { n: cartCount }), "cart")
    .text(t("btn_menu"), "menu");
}

export function cartKb(t: T, lines: CartLine[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const l of lines) {
    kb.text("➖", `dec:${l.product_id}`)
      .text(`${l.name} × ${l.qty}`, "noop")
      .text("➕", `inc:${l.product_id}`)
      .text("🗑", `rm:${l.product_id}`)
      .row();
  }
  if (lines.length > 0) kb.text(t("btn_checkout"), "checkout").row();
  return kb.text(t("btn_products"), "products").text(t("btn_menu"), "menu");
}

/** Under a product photo sent to a customer. */
export function photoKb(t: T, productId: number): InlineKeyboard {
  return new InlineKeyboard().text(t("btn_add_to_cart"), `padd:${productId}`).text(t("btn_cart_short"), "cart");
}

export function phoneKb(t: T): Keyboard {
  return new Keyboard().requestContact(t("btn_share_phone")).row().text(t("btn_cancel")).resized().oneTime();
}

export function locationKb(t: T): Keyboard {
  return new Keyboard().requestLocation(t("btn_send_location")).row().text(t("btn_cancel")).resized().oneTime();
}

export function confirmKb(t: T): InlineKeyboard {
  return new InlineKeyboard().text(t("btn_confirm_order"), "confirm").text(t("btn_cancel"), "cancel_checkout");
}

export function customerOrdersKb(t: T, orders: OrderWithShop[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const o of orders) {
    kb.text(`#${o.id} · ${o.shop_name} · ${statusLabel(t, o.status)}`, `corder:${o.id}`).row();
  }
  return kb.text(t("btn_menu"), "menu");
}

export function customerOrderKb(t: T, order: Order): InlineKeyboard {
  const kb = new InlineKeyboard();
  if (order.status === "awaiting_payment") {
    kb.text(t("btn_pay_retry"), `paylink:${order.id}`).text(t("btn_check_payment"), `paycheck:${order.id}`).row();
  }
  if (order.status === "pending" || order.status === "awaiting_payment") {
    kb.text(t("btn_cancel_order"), `ccancel:${order.id}`).row();
  }
  return kb.text(t("btn_refresh"), `corder:${order.id}`).text(t("btn_back_my_orders"), "myorders");
}

/**
 * Payment choice under the order summary. Online payment is offered only when Chapa is set up,
 * credit only when the customer has enough credit at this shop (creditLeft is the amount left).
 */
export function confirmPayKb(t: T, opts: { online: boolean; creditLeft?: string }): InlineKeyboard {
  const kb = new InlineKeyboard().text(t("btn_pay_cash"), "confirm").row();
  if (opts.online) kb.text(t("btn_pay_online"), "confirm_pay").row();
  if (opts.creditLeft) kb.text(t("btn_pay_credit", { available: opts.creditLeft }), "confirm_credit").row();
  return kb.text(t("btn_cancel"), "cancel_checkout");
}

/** The checkout link, a "check" button and cancel, for an order awaiting payment. */
export function payKb(t: T, orderId: number, checkoutUrl: string, totalText: string): InlineKeyboard {
  return new InlineKeyboard()
    .url(t("btn_pay_now", { total: totalText }), checkoutUrl)
    .row()
    .text(t("btn_check_payment"), `paycheck:${orderId}`)
    .row()
    .text(t("btn_cancel_order"), `ccancel:${orderId}`);
}

export function payRetryKb(t: T, orderId: number): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("btn_pay_retry"), `paylink:${orderId}`)
    .row()
    .text(t("btn_cancel_order"), `ccancel:${orderId}`);
}

export function trackKb(t: T, orderId: number): InlineKeyboard {
  return new InlineKeyboard().text(t("btn_track"), `corder:${orderId}`);
}

// ---------- shop owner ----------
export function ownerShopsKb(shops: Shop[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const s of shops) kb.text(`🏪 ${s.name}`, `own:${s.id}`).row();
  return kb;
}

export function ownerMenuKb(t: T, shop: Shop): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("btn_products"), `oprods:${shop.id}`)
    .text(t("btn_add_product"), `oadd:${shop.id}`)
    .row()
    .text(t("btn_open_orders"), `oorders:${shop.id}`)
    .text(t("btn_reports"), `rep:${shop.id}:today`)
    .row()
    .text(t("btn_credit"), `credit:${shop.id}`)
    .text(t("btn_delivery"), `odeliv:${shop.id}`)
    .row()
    .text(t("btn_hours"), `ohours:${shop.id}`);
}

/** Opening hours: change the hours, and one button per weekday to mark it open (✅) or closed (⛔). */
export function hoursKb(t: T, shop: Shop): InlineKeyboard {
  const kb = new InlineKeyboard().text(t("btn_change_hours"), `ohset:${shop.id}`);
  if (shop.open_min !== null) kb.text(t("btn_all_day"), `ohall:${shop.id}`);
  kb.row();
  WEEK.forEach((d, i) => {
    const icon = shop.closed_days.includes(String(d)) ? "⛔" : "✅";
    kb.text(`${icon} ${dayName(t.lang, d, "short")}`, `ohday:${shop.id}:${d}`);
    if (i === 3) kb.row();
  });
  return kb.row().text(t("btn_back"), `own:${shop.id}`);
}

export function deliveryKb(t: T, shopId: number): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("btn_change_fee"), `ofee:${shopId}`)
    .row()
    .text(t("btn_change_min"), `omin:${shopId}`)
    .row()
    .text(t("btn_back"), `own:${shopId}`);
}

export function ownerProductsKb(t: T, shop: Shop, products: Product[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const p of products) {
    const icon = !p.is_available ? "⛔" : p.stock === 0 ? "🚫" : "✅";
    const photo = p.photo_file_id ? " 🖼" : "";
    const stock = p.stock === null ? "" : ` · ${p.stock === 0 ? t("stock_sold_out") : t("stock_left", { n: p.stock })}`;
    kb.text(`${icon} ${p.name}${photo} — ${money(p.price_cents, t.lang)}${stock}`, `pview:${p.id}`).row();
  }
  return kb.text(t("btn_add_product"), `oadd:${shop.id}`).text(t("btn_back"), `own:${shop.id}`);
}

export function productKb(t: T, p: Product): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text(t("btn_rename"), `pren:${p.id}`)
    .text(t("btn_change_price"), `pprice:${p.id}`)
    .row()
    .text(t("btn_set_stock"), `pstock:${p.id}`)
    .text(t(p.photo_file_id ? "btn_change_photo" : "btn_set_photo"), `pphoto:${p.id}`)
    .row()
    .text(t("btn_set_category"), `pcat:${p.id}`)
    .row();
  if (p.photo_file_id) kb.text(t("btn_show_photo"), `pshow:${p.id}`).text(t("btn_remove_photo"), `pnophoto:${p.id}`).row();
  return kb
    .text(p.is_available ? t("btn_mark_unavailable") : t("btn_mark_available"), `ptog:${p.id}`)
    .row()
    .text(t("btn_back_products"), `oprods:${p.shop_id}`);
}

export function ownerOrdersKb(t: T, shop: Shop, orders: Order[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const o of orders) {
    const icon = o.status === "pending" ? "⏳" : o.status === "on_the_way" ? "🚚" : "✅";
    kb.text(`${icon} #${o.id} · ${money(o.total_cents, t.lang)}`, `oview:${o.id}`).row();
  }
  return kb.text(t("btn_back"), `own:${shop.id}`);
}

/** Buttons under an order card (FR8, FR9). */
export function orderActionsKb(t: T, order: Order): InlineKeyboard | undefined {
  if (order.status === "pending") {
    return new InlineKeyboard().text(t("btn_accept"), `oacc:${order.id}`).text(t("btn_reject"), `orej:${order.id}`);
  }
  if (order.status === "accepted") {
    return new InlineKeyboard()
      .text(t("btn_out_for_delivery"), `oway:${order.id}`)
      .text(t("btn_delivered"), `odone:${order.id}`);
  }
  if (order.status === "on_the_way") return new InlineKeyboard().text(t("btn_delivered"), `odone:${order.id}`);
  return undefined;
}

export function skipNoteKb(t: T): InlineKeyboard {
  return new InlineKeyboard().text(t("btn_skip"), "skipnote");
}

export function reportKb(t: T, shopId: number, current: Period): InlineKeyboard {
  const kb = new InlineKeyboard();
  PERIODS.forEach((p, i) => {
    const label = periodLabel(t, p);
    kb.text(p === current ? `• ${label} •` : label, `rep:${shopId}:${p}`);
    if (i % 2 === 1) kb.row();
  });
  return kb.text(t("btn_csv"), `repcsv:${shopId}:${current}`).text(t("btn_back"), `own:${shopId}`);
}

// ---------- shop owner: credit ----------
export function creditMenuKb(t: T, shopId: number, accounts: CreditAccountView[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const a of accounts) {
    const label = t("credit_account_btn", {
      icon: a.active ? "🧾" : "⏸",
      name: a.customer_name,
      balance: money(a.balance_cents, t.lang),
    });
    kb.text(label, `cacct:${shopId}:${a.customer_tg_id}`).row();
  }
  return kb.text(t("btn_give_credit"), `cgive:${shopId}`).text(t("btn_back"), `own:${shopId}`);
}

export function creditCustomersKb(t: T, shopId: number, customers: ShopCustomer[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const c of customers) kb.text(`👤 ${c.customer_name}`, `cnew:${shopId}:${c.customer_tg_id}`).row();
  return kb.text(t("btn_back_credit"), `credit:${shopId}`);
}

export function creditAccountKb(t: T, a: { shop_id: number; customer_tg_id: number; active: 0 | 1 }): InlineKeyboard {
  const id = `${a.shop_id}:${a.customer_tg_id}`;
  return new InlineKeyboard()
    .text(t("btn_record_payment"), `cpay:${id}`)
    .text(t("btn_change_limit"), `climit:${id}`)
    .row()
    .text(a.active ? t("btn_credit_off") : t("btn_credit_on"), `ctog:${id}`)
    .row()
    .text(t("btn_back_credit"), `credit:${a.shop_id}`);
}

// ---------- operator ----------
export function refundsKb(t: T, orderIds: number[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const id of orderIds) kb.text(t("btn_mark_refunded", { id }), `refunded:${id}`).row();
  return kb;
}

export function operatorShopsKb(t: T, shops: Shop[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const s of shops) {
    const action = s.is_open ? t("op_tap_close") : t("op_tap_open");
    kb.text(`${s.is_open ? "🟢" : "🔴"} #${s.id} ${s.name} — ${action}`, `stog:${s.id}`).row();
  }
  return kb;
}
