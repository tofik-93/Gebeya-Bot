// Shop owner features: FR8 order decision, FR9 completion, FR10 products, FR11 availability,
// plus delivery tracking, stock counts and sales reports. FR7 (order alerts) is sent from notify.ts.
import { Composer, InputFile } from "grammy";
import type { CreditEntry, OrderStatus, Product, Shop } from "../db/repo.js";
import { UserError } from "../errors.js";
import { addisTime, esc, money, orderCardText, statusLabel } from "../format.js";
import {
  creditAccountKb,
  creditCustomersKb,
  creditMenuKb,
  deliveryKb,
  hoursKb,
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
import {
  notifyCreditCharged,
  notifyCreditGranted,
  notifyCreditPayment,
  notifyCustomer,
  notifyOperatorsRefund,
  sendNoteToCustomer,
} from "../notify.js";
import { buildShopReport, ordersCsv, type Period, periodLabel, shopReportText } from "../reports.js";
import { type BotContext, resetFlow } from "../session.js";
import { matchId, render } from "../ui.js";
import { categoriesOf, matchCategory } from "../catalog.js";
import { closedDaysText, dayName, hoursText, isOpenAt, nextOpening, parseHours, toggleDay, whenText } from "../hours.js";
import { parseAmount, parseCategory, parseName, parseNote, parsePrice, parseStock } from "../validate.js";

export const owner = new Composer<BotContext>();

function shopHeader(ctx: BotContext, shop: Shop): string {
  const state = !shop.is_open ? "shop_closed_by_operator" : isOpenAt(shop) ? "shop_open" : "shop_outside_hours";
  return `🏪 <b>${esc(shop.name)}</b> — ${ctx.t(state)}`;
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
    t(product.photo_file_id ? "product_photo_yes" : "product_photo_no"),
    t("product_category", { category: product.category ? esc(product.category) : t("category_none") }),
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

// ---------- product photos ----------
owner.callbackQuery(/^pphoto:(\d+)$/, async (ctx) => {
  const { product } = assertProductOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = "edit_photo";
  ctx.session.draft = { shopId: product.shop_id, productId: product.id };
  await ctx.reply(ctx.t("ask_photo", { name: esc(product.name) }), { parse_mode: "HTML" });
});

owner.callbackQuery(/^pshow:(\d+)$/, async (ctx) => {
  const { product } = assertProductOwner(ctx, matchId(ctx));
  if (!product.photo_file_id) throw new UserError("photo_none");
  await ctx.answerCallbackQuery();
  await ctx.replyWithPhoto(product.photo_file_id, {
    caption: ctx.t("photo_caption", { name: esc(product.name), price: money(product.price_cents, ctx.t.lang) }),
    parse_mode: "HTML",
  });
});

owner.callbackQuery(/^pnophoto:(\d+)$/, async (ctx) => {
  const { product } = assertProductOwner(ctx, matchId(ctx));
  ctx.repo.setProductPhoto(product.id, null);
  await ctx.answerCallbackQuery(ctx.t("toast_photo_removed"));
  await showProduct(ctx, ctx.repo.getProduct(product.id)!);
});

owner.on("message:photo", async (ctx, next) => {
  const { step, draft } = ctx.session;
  if (step !== "edit_photo" || !draft?.productId) return next();
  const { product } = assertProductOwner(ctx, draft.productId); // checked again (FR15)
  // Telegram sends several sizes, smallest first: keep the largest.
  const photo = ctx.message.photo.at(-1)!;
  ctx.repo.setProductPhoto(product.id, photo.file_id);
  resetFlow(ctx.session);
  await ctx.reply(ctx.t("photo_saved"));
  await showProduct(ctx, ctx.repo.getProduct(product.id)!);
});

// ---------- product categories ----------
/** Category names already used in the shop. */
function shopCategories(ctx: BotContext, shopId: number): string[] {
  return categoriesOf(ctx.repo.listProducts(shopId)).map((c) => c.name);
}

owner.callbackQuery(/^pcat:(\d+)$/, async (ctx) => {
  const { product } = assertProductOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = "edit_category";
  ctx.session.draft = { shopId: product.shop_id, productId: product.id };
  const used = shopCategories(ctx, product.shop_id);
  const existing = used.length > 0 ? ctx.t("ask_category_existing", { list: used.map(esc).join(", ") }) : "";
  await ctx.reply(ctx.t("ask_category", { name: esc(product.name), existing }), { parse_mode: "HTML" });
});

const PRODUCT_STEPS = new Set([
  "add_name",
  "add_price",
  "edit_name",
  "edit_price",
  "edit_stock",
  "edit_photo",
  "edit_category",
]);

owner.on("message:text", async (ctx, next) => {
  const { step, draft } = ctx.session;
  if (!draft || !step || !PRODUCT_STEPS.has(step)) return next();
  const text = ctx.message.text;
  // Ownership is checked again at every step (FR15).
  const shop = assertShopOwner(ctx, draft.shopId);

  if (step === "edit_photo") throw new UserError("err_photo_expected");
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
  else if (step === "edit_category") {
    const category = parseCategory(text);
    ctx.repo.setProductCategory(product.id, category && matchCategory(shopCategories(ctx, shop.id), category));
  } else ctx.repo.setProductStock(product.id, parseStock(text));
  resetFlow(ctx.session);
  await ctx.reply(ctx.t("product_updated"));
  await showProduct(ctx, ctx.repo.getProduct(product.id)!);
});

// ---------- opening hours ----------
async function showHours(ctx: BotContext, shop: Shop): Promise<void> {
  const { t } = ctx;
  const next = nextOpening(shop);
  const now = isOpenAt(shop)
    ? t("hours_now_open")
    : next === undefined
      ? t("hours_now_never")
      : t("hours_now_closed", { when: whenText(t, next) });
  const text = t("hours_settings", {
    header: shopHeader(ctx, shop),
    hours: hoursText(t, shop),
    days: closedDaysText(t, shop),
    now,
  });
  await render(ctx, text, hoursKb(t, shop));
}

owner.callbackQuery(/^ohours:(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  await showHours(ctx, shop);
});

owner.callbackQuery(/^ohset:(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = "edit_hours";
  ctx.session.draft = { shopId: shop.id };
  await ctx.reply(ctx.t("ask_hours"));
});

owner.callbackQuery(/^ohall:(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, matchId(ctx));
  ctx.repo.setShopHours(shop.id, null);
  await ctx.answerCallbackQuery(ctx.t("hours_saved"));
  await showHours(ctx, ctx.repo.getShop(shop.id)!);
});

owner.callbackQuery(/^ohday:(\d+):([0-6])$/, async (ctx) => {
  const shop = assertShopOwner(ctx, Number(ctx.match[1]));
  const day = Number(ctx.match[2]);
  const days = toggleDay(shop.closed_days, day);
  ctx.repo.setClosedDays(shop.id, days);
  const name = dayName(ctx.t.lang, day);
  await ctx.answerCallbackQuery(ctx.t(days.includes(String(day)) ? "toast_day_closed" : "toast_day_open", { day: name }));
  await showHours(ctx, ctx.repo.getShop(shop.id)!);
});

owner.on("message:text", async (ctx, next) => {
  const { step, draft } = ctx.session;
  if (step !== "edit_hours" || !draft) return next();
  const shop = assertShopOwner(ctx, draft.shopId); // checked again (FR15)
  ctx.repo.setShopHours(shop.id, parseHours(ctx.message.text));
  resetFlow(ctx.session);
  await ctx.reply(ctx.t("hours_saved"));
  await showHours(ctx, ctx.repo.getShop(shop.id)!);
});

// ---------- delivery fee and minimum order ----------
async function showDelivery(ctx: BotContext, shop: Shop): Promise<void> {
  const { t } = ctx;
  const text = t("delivery_settings", {
    header: shopHeader(ctx, shop),
    fee: shop.delivery_fee_cents > 0 ? money(shop.delivery_fee_cents, t.lang) : t("delivery_free"),
    min: shop.min_order_cents > 0 ? money(shop.min_order_cents, t.lang) : t("min_none"),
  });
  await render(ctx, text, deliveryKb(t, shop.id));
}

owner.callbackQuery(/^odeliv:(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  await showDelivery(ctx, shop);
});

owner.callbackQuery(/^(ofee|omin):(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, Number(ctx.match[2]));
  const fee = ctx.match[1] === "ofee";
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = fee ? "edit_fee" : "edit_min";
  ctx.session.draft = { shopId: shop.id };
  await ctx.reply(ctx.t(fee ? "ask_delivery_fee" : "ask_min_order"));
});

owner.on("message:text", async (ctx, next) => {
  const { step, draft } = ctx.session;
  if (!draft || (step !== "edit_fee" && step !== "edit_min")) return next();
  const shop = assertShopOwner(ctx, draft.shopId); // checked again (FR15)
  const cents = parseAmount(ctx.message.text);
  if (step === "edit_fee") ctx.repo.setDeliveryFee(shop.id, cents);
  else ctx.repo.setMinOrder(shop.id, cents);
  resetFlow(ctx.session);
  await ctx.reply(ctx.t("delivery_saved"));
  await showDelivery(ctx, ctx.repo.getShop(shop.id)!);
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
  if (updated.status === "accepted" && updated.payment_method === "credit") {
    await notifyCreditCharged(ctx.api, ctx.repo, shop, updated);
  }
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

// ---------- customer credit ----------
async function showCreditMenu(ctx: BotContext, shop: Shop): Promise<void> {
  const accounts = ctx.repo.listCreditAccounts(shop.id);
  const header = shopHeader(ctx, shop);
  const total = accounts.reduce((n, a) => n + a.balance_cents, 0);
  const text =
    accounts.length === 0
      ? ctx.t("credit_menu_none", { header })
      : ctx.t("credit_menu", { header, total: money(total, ctx.t.lang) });
  await render(ctx, text, creditMenuKb(ctx.t, shop.id, accounts));
}

function entryLine(ctx: BotContext, e: CreditEntry): string {
  const amount = money(Math.abs(e.amount_cents), ctx.t.lang);
  const date = addisTime(e.created_at, ctx.t.lang);
  const key = e.kind === "charge" ? "credit_entry_charge" : e.kind === "payment" ? "credit_entry_payment" : "credit_entry_adjustment";
  const line = ctx.t(key, { amount, order: e.order_id ?? "", date });
  return e.note ? `${line} — <i>${esc(e.note)}</i>` : line;
}

async function showCreditAccount(ctx: BotContext, shopId: number, customerId: number): Promise<void> {
  const { t } = ctx;
  const account = ctx.repo.getCreditAccount(shopId, customerId);
  if (!account) throw new UserError("credit_no_account");
  const entries = ctx.repo.listCreditEntries(shopId, customerId, 10);
  const lines = [
    t("credit_account", {
      name: esc(account.customer_name),
      phone: esc(account.phone ?? "-"),
      balance: money(ctx.repo.creditBalance(shopId, customerId), t.lang),
      limit: money(account.limit_cents, t.lang),
      available: money(ctx.repo.creditAvailable(shopId, customerId) ?? 0, t.lang),
      status: t(account.active ? "credit_status_on" : "credit_status_off"),
    }),
  ];
  if (entries.length > 0) lines.push("", t("credit_history"), ...entries.map((e) => entryLine(ctx, e)));
  await render(ctx, lines.join("\n"), creditAccountKb(t, account));
}

/** Reads "<shopId>:<customerId>" from a credit button and checks that the user owns the shop. */
function creditTarget(ctx: BotContext): { shop: Shop; customerId: number } {
  const shop = assertShopOwner(ctx, Number(ctx.match![1]));
  return { shop, customerId: Number(ctx.match![2]) };
}

owner.callbackQuery(/^credit:(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  await showCreditMenu(ctx, shop);
});

owner.callbackQuery(/^cgive:(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  const customers = ctx.repo.listShopCustomers(shop.id, 10);
  const text = ctx.t(customers.length === 0 ? "credit_no_customers" : "credit_choose_customer");
  await render(ctx, text, creditCustomersKb(ctx.t, shop.id, customers));
});

owner.callbackQuery(/^cacct:(\d+):(\d+)$/, async (ctx) => {
  const { shop, customerId } = creditTarget(ctx);
  await ctx.answerCallbackQuery();
  await showCreditAccount(ctx, shop.id, customerId);
});

// Give credit to a customer who has ordered here, or change the limit: ask for the amount.
owner.callbackQuery(/^(cnew|climit):(\d+):(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, Number(ctx.match[2]));
  const customerId = Number(ctx.match[3]);
  const customer = ctx.repo.getShopCustomer(shop.id, customerId);
  const account = ctx.repo.getCreditAccount(shop.id, customerId);
  if (!customer && !account) throw new UserError("credit_no_account");
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = "credit_limit";
  ctx.session.creditDraft = { shopId: shop.id, customerId };
  const name = customer?.customer_name ?? account!.customer_name;
  await ctx.reply(ctx.t("ask_credit_limit", { name: esc(name) }), { parse_mode: "HTML" });
});

owner.callbackQuery(/^cpay:(\d+):(\d+)$/, async (ctx) => {
  const { shop, customerId } = creditTarget(ctx);
  const account = ctx.repo.getCreditAccount(shop.id, customerId);
  if (!account) throw new UserError("credit_no_account");
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = "credit_payment";
  ctx.session.creditDraft = { shopId: shop.id, customerId };
  const balance = money(ctx.repo.creditBalance(shop.id, customerId), ctx.t.lang);
  await ctx.reply(ctx.t("ask_credit_payment", { name: esc(account.customer_name), balance }), { parse_mode: "HTML" });
});

owner.callbackQuery(/^ctog:(\d+):(\d+)$/, async (ctx) => {
  const { shop, customerId } = creditTarget(ctx);
  const account = ctx.repo.getCreditAccount(shop.id, customerId);
  if (!account) throw new UserError("credit_no_account");
  ctx.repo.setCreditActive(shop.id, customerId, !account.active);
  await ctx.answerCallbackQuery(ctx.t(account.active ? "toast_credit_off" : "toast_credit_on"));
  await showCreditAccount(ctx, shop.id, customerId);
});

owner.on("message:text", async (ctx, next) => {
  const { step, creditDraft } = ctx.session;
  if (!creditDraft || (step !== "credit_limit" && step !== "credit_payment")) return next();
  const shop = assertShopOwner(ctx, creditDraft.shopId); // checked again (FR15)
  const { customerId } = creditDraft;
  const cents = parsePrice(ctx.message.text);
  const { t } = ctx;

  if (step === "credit_limit") {
    const existing = ctx.repo.getCreditAccount(shop.id, customerId);
    const customer =
      ctx.repo.getShopCustomer(shop.id, customerId) ??
      (existing && { customer_tg_id: customerId, customer_name: existing.customer_name, phone: existing.phone ?? "" });
    if (!customer) throw new UserError("credit_no_account");
    const account = ctx.repo.setCreditLimit(shop.id, customer, cents);
    resetFlow(ctx.session);
    await ctx.reply(t("credit_limit_saved", { name: esc(account.customer_name), limit: money(cents, t.lang) }), {
      parse_mode: "HTML",
    });
    if (!existing) await notifyCreditGranted(ctx.api, ctx.repo, shop, customerId, cents);
    return showCreditAccount(ctx, shop.id, customerId);
  }

  const balance = ctx.repo.recordCreditPayment(shop.id, customerId, cents, ctx.from.id);
  resetFlow(ctx.session);
  const account = ctx.repo.getCreditAccount(shop.id, customerId)!;
  await ctx.reply(
    t("credit_payment_saved", { name: esc(account.customer_name), balance: money(balance, t.lang) }),
    { parse_mode: "HTML" },
  );
  await notifyCreditPayment(ctx.api, ctx.repo, shop, customerId, cents);
  await showCreditAccount(ctx, shop.id, customerId);
});
