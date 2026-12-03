import { InlineKeyboard, Keyboard } from "grammy";
import type { CartLine, Order, OrderWithShop, Product, Shop } from "./db/repo.js";
import { money, STATUS_LABEL } from "./format.js";
import { PERIOD_LABEL, PERIODS, type Period } from "./reports.js";

export const CANCEL_TEXT = "❌ Cancel";

// ---------- customer ----------
export function shopListKb(shops: Shop[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const s of shops) kb.text(`🏪 ${s.name}`, `shop:${s.id}`).row();
  return kb;
}

export function shopMenuKb(cartCount: number): InlineKeyboard {
  return new InlineKeyboard()
    .text("🛍 Products", "products")
    .text(`🛒 Cart (${cartCount})`, "cart")
    .row()
    .text("📦 My orders", "myorders")
    .text("🏪 Other shops", "shoplist");
}

export function productsKb(products: Product[], cartCount: number): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const p of products) kb.text(`➕ ${p.name} — ${money(p.price_cents)}`, `add:${p.id}`).row();
  return kb.text(`🛒 Cart (${cartCount})`, "cart").text("⬅️ Menu", "menu");
}

export function cartKb(lines: CartLine[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const l of lines) {
    kb.text("➖", `dec:${l.product_id}`)
      .text(`${l.name} × ${l.qty}`, "noop")
      .text("➕", `inc:${l.product_id}`)
      .text("🗑", `rm:${l.product_id}`)
      .row();
  }
  if (lines.length > 0) kb.text("✅ Checkout", "checkout").row();
  return kb.text("🛍 Products", "products").text("⬅️ Menu", "menu");
}

export function phoneKb(): Keyboard {
  return new Keyboard().requestContact("📱 Share my phone number").row().text(CANCEL_TEXT).resized().oneTime();
}

export function locationKb(): Keyboard {
  return new Keyboard().requestLocation("📍 Send my location").row().text(CANCEL_TEXT).resized().oneTime();
}

export function confirmKb(): InlineKeyboard {
  return new InlineKeyboard().text("✅ Confirm order", "confirm").text("❌ Cancel", "cancel_checkout");
}

export function customerOrdersKb(orders: OrderWithShop[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const o of orders) {
    kb.text(`#${o.id} · ${o.shop_name} · ${STATUS_LABEL[o.status]}`, `corder:${o.id}`).row();
  }
  return kb.text("⬅️ Menu", "menu");
}

export function customerOrderKb(order: Order): InlineKeyboard {
  const kb = new InlineKeyboard();
  if (order.status === "pending") kb.text("🚫 Cancel order", `ccancel:${order.id}`).row();
  return kb.text("🔄 Refresh", `corder:${order.id}`).text("⬅️ My orders", "myorders");
}

// ---------- shop owner ----------
export function ownerShopsKb(shops: Shop[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const s of shops) kb.text(`🏪 ${s.name}`, `own:${s.id}`).row();
  return kb;
}

export function ownerMenuKb(shop: Shop): InlineKeyboard {
  return new InlineKeyboard()
    .text("📦 Products", `oprods:${shop.id}`)
    .text("➕ Add product", `oadd:${shop.id}`)
    .row()
    .text("📋 Open orders", `oorders:${shop.id}`)
    .text("📊 Reports", `rep:${shop.id}:today`);
}

export function ownerProductsKb(shop: Shop, products: Product[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const p of products) {
    kb.text(`${p.is_available ? "✅" : "⛔"} ${p.name} — ${money(p.price_cents)}`, `pview:${p.id}`).row();
  }
  return kb.text("➕ Add product", `oadd:${shop.id}`).text("⬅️ Back", `own:${shop.id}`);
}

export function productKb(p: Product): InlineKeyboard {
  return new InlineKeyboard()
    .text("✏️ Rename", `pren:${p.id}`)
    .text("💰 Change price", `pprice:${p.id}`)
    .row()
    .text(p.is_available ? "⛔ Mark unavailable" : "✅ Mark available", `ptog:${p.id}`)
    .row()
    .text("⬅️ Products", `oprods:${p.shop_id}`);
}

export function ownerOrdersKb(shop: Shop, orders: Order[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const o of orders) {
    const icon = o.status === "pending" ? "⏳" : o.status === "on_the_way" ? "🚚" : "✅";
    kb.text(`${icon} #${o.id} · ${money(o.total_cents)}`, `oview:${o.id}`).row();
  }
  return kb.text("⬅️ Back", `own:${shop.id}`);
}

/** Buttons under an order card (FR8, FR9). */
export function orderActionsKb(order: Order): InlineKeyboard | undefined {
  if (order.status === "pending") {
    return new InlineKeyboard().text("✅ Accept", `oacc:${order.id}`).text("❌ Reject", `orej:${order.id}`);
  }
  if (order.status === "accepted") {
    return new InlineKeyboard().text("🚚 Out for delivery", `oway:${order.id}`).text("🏁 Delivered", `odone:${order.id}`);
  }
  if (order.status === "on_the_way") return new InlineKeyboard().text("🏁 Delivered", `odone:${order.id}`);
  return undefined;
}

export function skipNoteKb(): InlineKeyboard {
  return new InlineKeyboard().text("Skip", "skipnote");
}

export function reportKb(shopId: number, current: Period): InlineKeyboard {
  const kb = new InlineKeyboard();
  PERIODS.forEach((p, i) => {
    kb.text(p === current ? `• ${PERIOD_LABEL[p]} •` : PERIOD_LABEL[p], `rep:${shopId}:${p}`);
    if (i % 2 === 1) kb.row();
  });
  return kb.text("⬇️ CSV", `repcsv:${shopId}:${current}`).text("⬅️ Back", `own:${shopId}`);
}

// ---------- operator ----------
export function operatorShopsKb(shops: Shop[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const s of shops) {
    kb.text(`${s.is_open ? "🟢" : "🔴"} #${s.id} ${s.name} — tap to ${s.is_open ? "close" : "open"}`, `stog:${s.id}`).row();
  }
  return kb;
}
