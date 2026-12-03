// Shop owner features: FR8 order decision, FR9 completion, FR10 products, FR11 availability,
// plus delivery tracking, stock counts and sales reports. FR7 (order alerts) is sent from notify.ts.
import { Composer, InputFile } from "grammy";
import type { OrderStatus, Product, Shop } from "../db/repo.js";
import { esc, money, orderCardText, statusLabel } from "../format.js";
import {
  orderActionsKb,
  ownerMenuKb,
  ownerOrdersKb,
  ownerProductsKb,
  ownerShopsKb,
  productKb,
  reportKb,
  skipNoteKb,
} from "../keyboards.js";
import { assertOrderOwner, assertProductOwner, assertShopOwner } from "../middleware/auth.js";
import { config } from "../config.js";
import { notifyCustomer, notifyOperatorsRefund, sendNoteToCustomer } from "../notify.js";
import { buildShopReport, ordersCsv, type Period, periodLabel, shopReportText } from "../reports.js";
import { type BotContext, resetFlow } from "../session.js";
import { matchId, render } from "../ui.js";
import { parseName, parseNote, parsePrice, parseStock } from "../validate.js";

export const owner = new Composer<BotContext>();

function shopHeader(ctx: BotContext, shop: Shop): string {
  return `🏪 <b>${esc(shop.name)}</b> — ${ctx.t(shop.is_open ? "shop_open" : "shop_closed_by_operator")}`;
}

async function showOwnerMenu(ctx: BotContext, shop: Shop): Promise<void> {
  const n = ctx.repo.listActiveOrders(shop.id).length;
  await render(ctx, ctx.t("owner_menu", { header: shopHeader(ctx, shop), n }), ownerMenuKb(ctx.t, shop));
}

async function showProducts(ctx: BotContext, shop: Shop): Promise<void> {
  const products = ctx.repo.listProducts(shop.id);
  const key = products.length === 0 ? "owner_no_products" : "owner_products_hint";
  await render(ctx, ctx.t(key, { header: shopHeader(ctx, shop) }), ownerProductsKb(ctx.t, shop, products));
}

function stockText(ctx: BotContext, product: Product): string {
  if (product.stock === null) return ctx.t("stock_not_counted");
  if (product.stock === 0) return ctx.t("stock_sold_out_hidden");
  return String(product.stock);
}

async function showProduct(ctx: BotContext, product: Product): Promise<void> {
  const { t } = ctx;
  const text = [
    `📦 <b>${esc(product.name)}</b>`,
    t("product_price", { price: money(product.price_cents, t.lang) }),
    t(product.is_available ? "product_available" : "product_unavailable"),
    t("product_stock", { stock: stockText(ctx, product) }),
  ].join("\n");
  await render(ctx, text, productKb(t, product));
}

// ---------- owner menu ----------
owner.command("myshop", async (ctx) => {
  resetFlow(ctx.session);
  const shops = ctx.repo.listShopsByOwner(ctx.from!.id);
  if (shops.length === 0) {
    await ctx.reply(ctx.t("owner_no_shop"));
    return;
  }
  if (shops.length === 1) return showOwnerMenu(ctx, shops[0]);
  await ctx.reply(ctx.t("owner_choose_shop"), { reply_markup: ownerShopsKb(shops) });
});

owner.callbackQuery(/^own:(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  await showOwnerMenu(ctx, shop);
});

// ---------- FR10 / FR11: products ----------
owner.callbackQuery(/^oprods:(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  await showProducts(ctx, shop);
});

owner.callbackQuery(/^pview:(\d+)$/, async (ctx) => {
  const { product } = assertProductOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  await showProduct(ctx, product);
});

owner.callbackQuery(/^ptog:(\d+)$/, async (ctx) => {
  const { product } = assertProductOwner(ctx, matchId(ctx));
  ctx.repo.setProductAvailable(product.id, !product.is_available);
  await ctx.answerCallbackQuery(ctx.t(product.is_available ? "toast_marked_unavailable" : "toast_marked_available"));
  await showProduct(ctx, ctx.repo.getProduct(product.id)!);
});

owner.callbackQuery(/^oadd:(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = "add_name";
  ctx.session.draft = { shopId: shop.id };
  await ctx.reply(ctx.t("ask_new_product_name", { shop: esc(shop.name) }), { parse_mode: "HTML" });
});

owner.callbackQuery(/^pren:(\d+)$/, async (ctx) => {
  const { product } = assertProductOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = "edit_name";
  ctx.session.draft = { shopId: product.shop_id, productId: product.id };
  await ctx.reply(ctx.t("ask_rename", { name: esc(product.name) }), { parse_mode: "HTML" });
});

owner.callbackQuery(/^pprice:(\d+)$/, async (ctx) => {
  const { product } = assertProductOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = "edit_price";
  ctx.session.draft = { shopId: product.shop_id, productId: product.id };
  await ctx.reply(ctx.t("ask_new_price", { name: esc(product.name), price: money(product.price_cents, ctx.t.lang) }), {
    parse_mode: "HTML",
  });
});

owner.callbackQuery(/^pstock:(\d+)$/, async (ctx) => {
  const { product } = assertProductOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = "edit_stock";
  ctx.session.draft = { shopId: product.shop_id, productId: product.id };
  const stock = product.stock === null ? ctx.t("stock_not_counted") : String(product.stock);
  await ctx.reply(ctx.t("ask_stock", { name: esc(product.name), stock }), { parse_mode: "HTML" });
});

const PRODUCT_STEPS = new Set(["add_name", "add_price", "edit_name", "edit_price", "edit_stock"]);

owner.on("message:text", async (ctx, next) => {
  const { step, draft } = ctx.session;
  if (!draft || !step || !PRODUCT_STEPS.has(step)) return next();
  const text = ctx.message.text;
  // Ownership is checked again at every step (FR15).
  const shop = assertShopOwner(ctx, draft.shopId);

  if (step === "add_name") {
    draft.name = parseName(text);
    ctx.session.step = "add_price";
    await ctx.reply(ctx.t("ask_product_price", { name: esc(draft.name) }), { parse_mode: "HTML" });
    return;
  }
  if (step === "add_price") {
    const product = ctx.repo.addProduct(shop.id, draft.name!, parsePrice(text));
    resetFlow(ctx.session);
    await ctx.reply(ctx.t("product_added"));
    return showProduct(ctx, product);
  }

  const { product } = assertProductOwner(ctx, draft.productId!);
  if (step === "edit_name") ctx.repo.renameProduct(product.id, parseName(text));
  else if (step === "edit_price") ctx.repo.setProductPrice(product.id, parsePrice(text));
  else ctx.repo.setProductStock(product.id, parseStock(text));
  resetFlow(ctx.session);
  await ctx.reply(ctx.t("product_updated"));
  await showProduct(ctx, ctx.repo.getProduct(product.id)!);
});

// ---------- orders ----------
owner.callbackQuery(/^oorders:(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  const orders = ctx.repo.listActiveOrders(shop.id);
  const key = orders.length === 0 ? "no_open_orders" : "open_orders_hint";
  await render(ctx, ctx.t(key, { header: shopHeader(ctx, shop) }), ownerOrdersKb(ctx.t, shop, orders));
});

owner.callbackQuery(/^oview:(\d+)$/, async (ctx) => {
  const { order, shop } = assertOrderOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  await ctx.reply(orderCardText(ctx.t, shop, order, ctx.repo.getOrderItems(order.id)), {
    parse_mode: "HTML",
    reply_markup: orderActionsKb(ctx.t, order),
    link_preview_options: { is_disabled: true },
  });
  if (order.lat != null && order.lng != null) await ctx.replyWithLocation(order.lat, order.lng);
});

const ACTIONS: Record<string, OrderStatus> = {
  oacc: "accepted",
  orej: "rejected",
  oway: "on_the_way",
  odone: "done",
};

// FR8 accept / reject, FR9 mark done, plus "out for delivery" for order tracking.
owner.callbackQuery(/^(oacc|orej|oway|odone):(\d+)$/, async (ctx) => {
  const { t } = ctx;
  const to = ACTIONS[ctx.match[1]];
  const orderId = Number(ctx.match[2]);
  const { shop } = assertOrderOwner(ctx, orderId);
  const updated = ctx.repo.transitionOrder(orderId, to, ctx.from.id);
  if (!updated) {
    const current = ctx.repo.getOrder(orderId)!;
    await ctx.answerCallbackQuery({ text: t("already_handled", { status: statusLabel(t, current.status) }), show_alert: true });
    await render(ctx, orderCardText(t, shop, current, ctx.repo.getOrderItems(current.id)), orderActionsKb(t, current));
    return;
  }
  await ctx.answerCallbackQuery(statusLabel(t, updated.status));
  await render(ctx, orderCardText(t, shop, updated, ctx.repo.getOrderItems(updated.id)), orderActionsKb(t, updated));
  await notifyCustomer(ctx.api, ctx.repo, shop, updated);
  // Rejecting an order paid online: the operators refund it in Chapa.
  if (updated.payment_status === "refund_due") {
    const ref = ctx.repo.latestPayment(updated.id)?.chapa_reference ?? "-";
    await notifyOperatorsRefund(ctx.api, ctx.repo, config.operatorIds, shop, updated, ref);
  }

  if (updated.status === "on_the_way") {
    resetFlow(ctx.session);
    ctx.session.step = "eta_note";
    ctx.session.noteOrderId = updated.id;
    await ctx.reply(t("ask_eta_note", { id: updated.id }), { reply_markup: skipNoteKb(t) });
  }
});

// ---------- delivery note (order tracking) ----------
owner.callbackQuery("skipnote", async (ctx) => {
  resetFlow(ctx.session);
  await ctx.answerCallbackQuery(ctx.t("no_note_sent"));
  await ctx.editMessageReplyMarkup().catch(() => undefined);
});

owner.on("message:text", async (ctx, next) => {
  const orderId = ctx.session.noteOrderId;
  if (ctx.session.step !== "eta_note" || !orderId) return next();
  const { order, shop } = assertOrderOwner(ctx, orderId);
  const note = parseNote(ctx.message.text);
  ctx.repo.setEventNote(order.id, "on_the_way", note);
  resetFlow(ctx.session);
  await sendNoteToCustomer(ctx.api, ctx.repo, shop, order, note);
  await ctx.reply(ctx.t("note_sent", { id: order.id }));
});

// ---------- sales reports ----------
owner.callbackQuery(/^rep:(\d+):(today|7d|month|lastmonth)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, Number(ctx.match[1]));
  const period = ctx.match[2] as Period;
  await ctx.answerCallbackQuery();
  const report = buildShopReport(ctx.repo, shop.id, period);
  await render(ctx, shopReportText(ctx.t, shop, period, report), reportKb(ctx.t, shop.id, period));
});

owner.callbackQuery(/^repcsv:(\d+):(today|7d|month|lastmonth)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, Number(ctx.match[1]));
  const period = ctx.match[2] as Period;
  await ctx.answerCallbackQuery(ctx.t("csv_preparing"));
  const csv = ordersCsv(ctx.repo, shop.id, period);
  const fileName = `orders-shop${shop.id}-${period}-${new Date().toISOString().slice(0, 10)}.csv`;
  await ctx.replyWithDocument(new InputFile(Buffer.from(csv, "utf8"), fileName), {
    caption: `${shop.name} — ${periodLabel(ctx.t, period)}`,
  });
});
