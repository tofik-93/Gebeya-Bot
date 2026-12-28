// Customer features: FR1 menu, FR2 products, FR3 cart, FR4 delivery details, FR5 confirmation,
// plus order tracking and the language choice. FR6 (order result) is sent from owner handlers via notify.ts.
import { Composer } from "grammy";
import type { Shop } from "../db/repo.js";
import { checkoutTotals, overStock } from "../db/repo.js";
import { UserError } from "../errors.js";
import { categoriesOf, inCategory, searchProducts } from "../catalog.js";
import { closedDaysText, hasHours, hoursText, isOpenAt, nextOpening, whenText } from "../hours.js";
import { cartText, customerName, customerOrderText, deliveryText, esc, itemsText, money, totalsText } from "../format.js";
import { isLang, translator } from "../i18n/index.js";
import {
  cartKb,
  categoriesKb,
  confirmKb,
  confirmPayKb,
  payKb,
  customerOrderKb,
  customerOrdersKb,
  isCancelText,
  languageKb,
  locationKb,
  phoneKb,
  photoKb,
  productsKb,
  shopListKb,
  shopMenuKb,
} from "../keyboards.js";
import { config } from "../config.js";
import type { Order } from "../db/repo.js";
import { notifyLowStock, notifyOperatorsRefund, notifyOwnerCancelled, sendOrderToOwner } from "../notify.js";
import { type BotContext, resetFlow } from "../session.js";
import { matchId, render } from "../ui.js";
import { parseAddress, parseLocation, parsePhone, parseSearch } from "../validate.js";

export const customer = new Composer<BotContext>();

/** The shop the customer is browsing. Throws if none is chosen or it is switched off (FR13). */
function currentShop(ctx: BotContext): Shop {
  const id = ctx.session.shopId;
  const shop = id ? ctx.repo.getShop(id) : undefined;
  if (!shop) throw new UserError("no_shop");
  if (!shop.is_open) throw new UserError("shop_closed", { shop: shop.name });
  return shop;
}

async function showShopList(ctx: BotContext): Promise<void> {
  const shops = ctx.repo.listOpenShops();
  if (shops.length === 0) {
    await render(ctx, ctx.t("welcome_no_shops"));
    return;
  }
  await render(ctx, ctx.t("welcome_choose"), shopListKb(ctx.t, shops));
}

/** "Opens tomorrow at 08:00", for a shop outside its opening hours. */
function opensText(ctx: BotContext, shop: Shop): string {
  const next = nextOpening(shop);
  return next === undefined ? ctx.t("opens_unknown") : whenText(ctx.t, next);
}

/** The shop's hours under its menu, and a note when it is closed now. */
function hoursNote(ctx: BotContext, shop: Shop): string {
  if (!hasHours(shop)) return "";
  const { t } = ctx;
  const closedDays = shop.closed_days ? t("shop_menu_closed_days", { days: closedDaysText(t, shop) }) : "";
  let note = `\n\n${t("shop_menu_hours", { hours: hoursText(t, shop), closed: closedDays })}`;
  if (!isOpenAt(shop)) note += `\n${t("shop_menu_closed_now", { when: opensText(ctx, shop) })}`;
  return note;
}

async function showMenu(ctx: BotContext, shop: Shop): Promise<void> {
  const count = ctx.repo.cartCount(ctx.from!.id, shop.id);
  const text = ctx.t("shop_menu", { shop: esc(shop.name), hours: hoursNote(ctx, shop) });
  await render(ctx, text, shopMenuKb(ctx.t, count));
}

/**
 * The product list. A shop that uses categories first shows them (FR2 with categories);
 * the customer's choice (a category, all products, or a search) is kept in the session.
 */
async function showProducts(ctx: BotContext): Promise<void> {
  const { t } = ctx;
  const shop = currentShop(ctx);
  const products = ctx.repo.listProducts(shop.id, true);
  const count = ctx.repo.cartCount(ctx.from!.id, shop.id);
  const categories = categoriesOf(products);
  const browse = ctx.session.browse;
  const name = esc(shop.name);
  const back = categories.length > 0 ? ("categories" as const) : ("products" as const);

  if (browse?.kind === "search") {
    const found = searchProducts(products, browse.query);
    const query = esc(browse.query);
    const text = found.length === 0 ? t("search_none", { query }) : t("search_results", { query, n: found.length });
    await render(ctx, text, productsKb(t, found, count, { search: "again", back }));
    return;
  }
  if (products.length === 0) {
    await render(ctx, t("products_none", { shop: name }), productsKb(t, [], count));
    return;
  }
  if (categories.length === 0 || browse?.kind === "all") {
    const nav = { search: "search" as const, back: categories.length > 0 ? back : undefined };
    await render(ctx, t("products_tap", { shop: name }), productsKb(t, products, count, nav));
    return;
  }
  if (browse?.kind === "category" || browse?.kind === "other") {
    const category = browse.kind === "category" ? browse.name : null;
    const list = inCategory(products, category);
    if (list.length > 0) {
      const title = category ? esc(category) : t("category_other");
      await render(ctx, t("category_title", { category: title, shop: name }), productsKb(t, list, count, { back }));
      return;
    }
    ctx.session.browse = undefined; // that category is empty now: show the overview
  }
  ctx.session.categories = categories.map((c) => c.name);
  const other = inCategory(products, null).length;
  await render(ctx, t("products_categories", { shop: name }), categoriesKb(t, categories, other, count));
}

async function showCart(ctx: BotContext): Promise<void> {
  const shop = currentShop(ctx);
  const lines = ctx.repo.getCart(ctx.from!.id, shop.id);
  await render(ctx, cartText(ctx.t, shop, lines), cartKb(ctx.t, lines));
}

async function selectShop(ctx: BotContext, shopId: number): Promise<void> {
  const shop = ctx.repo.getShop(shopId);
  if (!shop) throw new UserError("shop_not_found");
  resetFlow(ctx.session);
  ctx.session.shopId = shop.id;
  ctx.session.browse = undefined;
  currentShop(ctx); // throws if closed
  await showMenu(ctx, shop);
}

/** What /start does once the language is known: open the linked shop, the last shop, or the shop list. */
async function startWith(ctx: BotContext, payload: string): Promise<void> {
  const m = /^shop_(\d+)$/.exec(payload.trim());
  if (m) return selectShop(ctx, Number(m[1]));
  const id = ctx.session.shopId;
  const shop = id ? ctx.repo.getShop(id) : undefined;
  if (shop?.is_open) return showMenu(ctx, shop);
  return showShopList(ctx);
}

// ---------- FR1: start and menu ----------
customer.command("start", async (ctx) => {
  resetFlow(ctx.session);
  // New users choose a language first; the shop link they came from is kept for afterwards.
  if (!ctx.repo.getUserLang(ctx.from!.id)) {
    ctx.session.pendingStart = ctx.match;
    await ctx.reply(ctx.t("lang_choose"), { reply_markup: languageKb() });
    return;
  }
  await startWith(ctx, ctx.match);
});

// ---------- language ----------
customer.command("language", async (ctx) => {
  await ctx.reply(ctx.t("lang_choose"), { reply_markup: languageKb() });
});

customer.callbackQuery(/^lang:(\w+)$/, async (ctx) => {
  const lang = ctx.match[1];
  if (!isLang(lang)) throw new UserError("invalid_request");
  ctx.repo.setUserLang(ctx.from.id, lang);
  ctx.t = translator(lang);
  await ctx.answerCallbackQuery(ctx.t("lang_set"));
  const pending = ctx.session.pendingStart;
  if (pending === undefined) {
    await render(ctx, ctx.t("lang_set"));
    return;
  }
  // First start: the language picker turns into the shop menu.
  ctx.session.pendingStart = undefined;
  await startWith(ctx, pending);
});

customer.callbackQuery("shoplist", async (ctx) => {
  await ctx.answerCallbackQuery();
  await showShopList(ctx);
});
customer.callbackQuery(/^shop:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await selectShop(ctx, matchId(ctx));
});

customer.command("menu", async (ctx) => {
  if (!ctx.session.shopId) return showShopList(ctx);
  await showMenu(ctx, currentShop(ctx));
});
customer.callbackQuery("menu", async (ctx) => {
  await ctx.answerCallbackQuery();
  const id = ctx.session.shopId;
  const shop = id ? ctx.repo.getShop(id) : undefined;
  if (shop?.is_open) await showMenu(ctx, shop);
  else await showShopList(ctx);
});

// ---------- FR2: product list ----------
customer.callbackQuery("products", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.browse = undefined;
  await showProducts(ctx);
});

// ---------- categories and search ----------
customer.callbackQuery(/^cat:(\d+|all|other)$/, async (ctx) => {
  const pick = ctx.match[1];
  if (pick === "all" || pick === "other") ctx.session.browse = { kind: pick };
  else {
    const name = ctx.session.categories?.[Number(pick)];
    if (!name) throw new UserError("menu_outdated");
    ctx.session.browse = { kind: "category", name };
  }
  await ctx.answerCallbackQuery();
  await showProducts(ctx);
});

async function runSearch(ctx: BotContext, input: string): Promise<void> {
  currentShop(ctx);
  ctx.session.step = undefined;
  ctx.session.browse = { kind: "search", query: parseSearch(input) };
  await showProducts(ctx);
}

async function askSearch(ctx: BotContext): Promise<void> {
  currentShop(ctx);
  resetFlow(ctx.session);
  ctx.session.step = "search";
  await ctx.reply(ctx.t("ask_search"));
}

customer.command("search", async (ctx) => {
  if (ctx.match.trim()) return runSearch(ctx, ctx.match);
  await askSearch(ctx);
});
customer.callbackQuery("search", async (ctx) => {
  await ctx.answerCallbackQuery();
  await askSearch(ctx);
});
customer.on("message:text", async (ctx, next) => {
  if (ctx.session.step !== "search") return next();
  await runSearch(ctx, ctx.message.text);
});

// ---------- FR3: cart ----------
customer.command("cart", showCart);
customer.callbackQuery("cart", async (ctx) => {
  await ctx.answerCallbackQuery();
  await showCart(ctx);
});
customer.callbackQuery("noop", (ctx) => ctx.answerCallbackQuery());

// add: from the product list (the list is redrawn); padd: from under a product photo (just a toast).
customer.callbackQuery(/^(add|padd):(\d+)$/, async (ctx) => {
  const shop = currentShop(ctx);
  const product = ctx.repo.getProduct(Number(ctx.match[2]));
  if (!product || product.shop_id !== shop.id) throw new UserError("menu_outdated");
  const qty = ctx.repo.changeQty(ctx.from.id, product, +1);
  await ctx.answerCallbackQuery(ctx.t("added", { name: product.name, qty }));
  if (ctx.match[1] === "add") await showProducts(ctx);
});

// Product photo: sent as a new message with an "add to cart" button.
customer.callbackQuery(/^pic:(\d+)$/, async (ctx) => {
  const shop = currentShop(ctx);
  const product = ctx.repo.getProduct(matchId(ctx));
  if (!product || product.shop_id !== shop.id || !product.is_available || product.stock === 0) {
    throw new UserError("menu_outdated");
  }
  if (!product.photo_file_id) throw new UserError("photo_none");
  await ctx.answerCallbackQuery();
  await ctx.replyWithPhoto(product.photo_file_id, {
    caption: ctx.t("photo_caption", { name: esc(product.name), price: money(product.price_cents, ctx.t.lang) }),
    parse_mode: "HTML",
    reply_markup: photoKb(ctx.t, product.id),
  });
});

customer.callbackQuery(/^(inc|dec):(\d+)$/, async (ctx) => {
  const delta = ctx.match[1] === "inc" ? +1 : -1;
  const shop = currentShop(ctx);
  const product = ctx.repo.getProduct(Number(ctx.match[2]));
  if (!product || product.shop_id !== shop.id) throw new UserError("cart_outdated");
  const qty = ctx.repo.changeQty(ctx.from.id, product, delta);
  await ctx.answerCallbackQuery(qty === 0 ? ctx.t("removed_name", { name: product.name }) : `${product.name}: ${qty}`);
  await showCart(ctx);
});

customer.callbackQuery(/^rm:(\d+)$/, async (ctx) => {
  ctx.repo.removeFromCart(ctx.from.id, matchId(ctx));
  await ctx.answerCallbackQuery(ctx.t("removed"));
  await showCart(ctx);
});

// ---------- FR4: delivery details ----------
customer.callbackQuery("checkout", async (ctx) => {
  const shop = currentShop(ctx);
  const lines = ctx.repo.getCart(ctx.from.id, shop.id);
  if (lines.length === 0) throw new UserError("err_cart_empty");
  if (lines.some((l) => !l.is_available)) throw new UserError("checkout_remove_unavailable");
  if (lines.some(overStock)) throw new UserError("checkout_lower_qty");
  if (!isOpenAt(shop)) throw new UserError("shop_closed_now", { shop: shop.name, when: opensText(ctx, shop) });
  if (checkoutTotals(shop, lines).short > 0) {
    throw new UserError("err_min_order", { min: (shop.min_order_cents / 100).toFixed(2) });
  }
  await ctx.answerCallbackQuery();
  ctx.session.step = "checkout_phone";
  ctx.session.checkout = {};
  await ctx.reply(ctx.t("ask_phone"), { reply_markup: phoneKb(ctx.t) });
});

async function cancelCheckout(ctx: BotContext): Promise<void> {
  resetFlow(ctx.session);
  await ctx.reply(ctx.t("checkout_cancelled"), { reply_markup: { remove_keyboard: true } });
}

async function askLocation(ctx: BotContext, phone: string): Promise<void> {
  ctx.session.checkout = { ...ctx.session.checkout, phone };
  ctx.session.step = "checkout_location";
  await ctx.reply(ctx.t("ask_location"), { reply_markup: locationKb(ctx.t) });
}

customer.on("message:contact", async (ctx, next) => {
  if (ctx.session.step !== "checkout_phone") return next();
  await askLocation(ctx, parsePhone(ctx.message.contact.phone_number));
});

customer.on("message:location", async (ctx, next) => {
  if (ctx.session.step !== "checkout_location") return next();
  const { lat, lng } = parseLocation(ctx.message.location.latitude, ctx.message.location.longitude);
  ctx.session.checkout = { ...ctx.session.checkout, lat, lng, addressText: undefined };
  await showSummary(ctx);
});

customer.on("message:text", async (ctx, next) => {
  const step = ctx.session.step;
  if (step !== "checkout_phone" && step !== "checkout_location" && step !== "checkout_confirm") return next();
  const text = ctx.message.text;
  if (isCancelText(text)) return cancelCheckout(ctx);
  if (step === "checkout_phone") return askLocation(ctx, parsePhone(text));
  if (step === "checkout_location") {
    ctx.session.checkout = { ...ctx.session.checkout, addressText: parseAddress(text), lat: undefined, lng: undefined };
    return showSummary(ctx);
  }
  await ctx.reply(ctx.t("use_confirm_buttons"));
});

// ---------- FR5: review and confirm ----------
async function showSummary(ctx: BotContext): Promise<void> {
  const { t } = ctx;
  const shop = currentShop(ctx);
  const lines = ctx.repo.getCart(ctx.from!.id, shop.id).filter((l) => l.is_available);
  if (lines.length === 0) {
    resetFlow(ctx.session);
    throw new UserError("err_cart_empty");
  }
  ctx.session.step = "checkout_confirm";
  const c = ctx.session.checkout ?? {};
  await ctx.reply(t("summary_thanks"), { reply_markup: { remove_keyboard: true } });
  const items = lines.map((l) => ({ name: l.name, qty: l.qty, unit_price_cents: l.price_cents }));
  // "Pay later" is offered only when the customer's credit at this shop covers the whole order.
  const totals = checkoutTotals(shop, lines);
  const creditLeft = ctx.repo.creditAvailable(shop.id, ctx.from!.id);
  const creditOk = creditLeft !== undefined && creditLeft >= totals.total;
  const choices = !!ctx.pay || creditOk;
  const text = [
    t("summary_title", { shop: esc(shop.name) }),
    "",
    itemsText(t, items),
    "",
    ...totalsText(t, totals),
    "",
    `📞 ${esc(c.phone ?? "")}`,
    deliveryText(t, c),
    "",
    t(choices ? "summary_hint_pay" : "summary_hint"),
  ].join("\n");
  const keyboard = choices
    ? confirmPayKb(t, { online: !!ctx.pay, creditLeft: creditOk ? money(creditLeft, t.lang) : undefined })
    : confirmKb(t);
  await ctx.reply(text, { parse_mode: "HTML", reply_markup: keyboard, link_preview_options: { is_disabled: true } });
}

customer.callbackQuery("cancel_checkout", async (ctx) => {
  await ctx.answerCallbackQuery(ctx.t("cancelled_short"));
  await ctx.editMessageReplyMarkup().catch(() => undefined);
  await cancelCheckout(ctx);
});

/** Creates the order from the cart and the delivery details collected in the session. */
function placeFromSession(ctx: BotContext, paymentMethod: "cash" | "chapa" | "credit") {
  const c = ctx.session.checkout;
  if (ctx.session.step !== "checkout_confirm" || !c?.phone) throw new UserError("summary_outdated");
  const shop = currentShop(ctx);
  const order = ctx.repo.placeOrder({
    shopId: shop.id,
    customerId: ctx.from!.id,
    customerName: customerName(ctx.from!),
    phone: c.phone,
    lat: c.lat,
    lng: c.lng,
    addressText: c.addressText,
    paymentMethod,
  });
  resetFlow(ctx.session);
  return { shop, order };
}

async function sendPayLink(ctx: BotContext, order: Order, url: string): Promise<void> {
  const total = money(order.total_cents, ctx.t.lang);
  await ctx.reply(ctx.t("pay_link", { id: order.id, total, min: ctx.pay!.timeoutMin }), {
    parse_mode: "HTML",
    reply_markup: payKb(ctx.t, order.id, url, total),
  });
}

// Pay online: the order waits for payment and reaches the shop once Chapa confirms it.
customer.callbackQuery("confirm_pay", async (ctx) => {
  if (!ctx.pay) throw new UserError("pay_unavailable");
  const { order } = placeFromSession(ctx, "chapa");
  let url: string;
  try {
    url = await ctx.pay.start(order);
  } catch (err) {
    console.error(`Could not start Chapa payment for order #${order.id}:`, err);
    // Undo: cancel the order (stock goes back) and give the customer their cart again.
    ctx.repo.transitionOrder(order.id, "cancelled", ctx.from.id);
    ctx.repo.restoreCart(order.id);
    throw new UserError("pay_unavailable");
  }
  await ctx.answerCallbackQuery();
  await ctx.editMessageReplyMarkup().catch(() => undefined);
  await sendPayLink(ctx, order, url);
});

customer.callbackQuery(/^confirm(_credit)?$/, async (ctx) => {
  // Cash on delivery, or "pay later" on the customer's credit at this shop (checked again when placing).
  const { shop, order } = placeFromSession(ctx, ctx.match[1] ? "credit" : "cash");
  await ctx.answerCallbackQuery(ctx.t("order_sent_toast"));
  await ctx.editMessageReplyMarkup().catch(() => undefined);
  await ctx.reply(ctx.t("order_sent", { id: order.id, shop: esc(shop.name) }), {
    parse_mode: "HTML",
    reply_markup: customerOrderKb(ctx.t, order),
  });
  await sendOrderToOwner(ctx.api, ctx.repo, shop, order);
  await notifyLowStock(ctx.api, ctx.repo, shop, ctx.repo.lowStockInOrder(order.id));
});

// ---------- order tracking ----------
async function showMyOrders(ctx: BotContext): Promise<void> {
  const orders = ctx.repo.listCustomerOrders(ctx.from!.id, 10);
  await render(ctx, ctx.t(orders.length === 0 ? "my_orders_none" : "my_orders_title"), customerOrdersKb(ctx.t, orders));
}

/** Loads an order that belongs to the user pressing the button. */
function myOrder(ctx: BotContext, orderId: number) {
  const order = ctx.repo.getOrder(orderId);
  if (!order || order.customer_tg_id !== ctx.from!.id) throw new UserError("order_not_found");
  return { order, shop: ctx.repo.getShop(order.shop_id)! };
}

async function showOrder(ctx: BotContext, orderId: number): Promise<void> {
  const { order, shop } = myOrder(ctx, orderId);
  const text = customerOrderText(
    ctx.t,
    shop.name,
    order,
    ctx.repo.getOrderItems(order.id),
    ctx.repo.getOrderEvents(order.id),
  );
  await render(ctx, text, customerOrderKb(ctx.t, order));
}

customer.command("orders", showMyOrders);
customer.callbackQuery("myorders", async (ctx) => {
  await ctx.answerCallbackQuery();
  await showMyOrders(ctx);
});

customer.callbackQuery(/^corder:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await showOrder(ctx, matchId(ctx));
});

customer.callbackQuery(/^ccancel:(\d+)$/, async (ctx) => {
  const { order: before, shop } = myOrder(ctx, matchId(ctx));
  const cancelled = ctx.repo.transitionOrder(before.id, "cancelled", ctx.from.id);
  if (!cancelled) throw new UserError("cannot_cancel");
  const refund = cancelled.payment_status === "refund_due";
  await ctx.answerCallbackQuery({ text: ctx.t(refund ? "order_cancelled_refund" : "order_cancelled_toast"), show_alert: refund });
  await showOrder(ctx, cancelled.id);
  // The shop only knew about the order if it was past the payment step.
  if (before.status === "pending") await notifyOwnerCancelled(ctx.api, ctx.repo, shop, cancelled);
  if (refund) {
    const ref = ctx.repo.latestPayment(cancelled.id)?.chapa_reference ?? "-";
    await notifyOperatorsRefund(ctx.api, ctx.repo, config.operatorIds, shop, cancelled, ref);
  }
});

// ---------- customer credit ----------
customer.command("credit", async (ctx) => {
  const { t } = ctx;
  const accounts = ctx.repo.customerCreditAccounts(ctx.from!.id);
  if (accounts.length === 0) {
    await ctx.reply(t("my_credit_none"));
    return;
  }
  const lines = accounts.map((a) =>
    t("my_credit_shop", {
      shop: esc(ctx.repo.getShop(a.shop_id)?.name ?? `#${a.shop_id}`),
      balance: money(a.balance_cents, t.lang),
      limit: money(a.limit_cents, t.lang),
      available: money(ctx.repo.creditAvailable(a.shop_id, a.customer_tg_id) ?? 0, t.lang),
      paused: a.active ? "" : t("my_credit_paused"),
    }),
  );
  await ctx.reply(`${t("my_credit_title")}\n\n${lines.join("\n\n")}`, { parse_mode: "HTML" });
});

// ---------- online payment ----------
/** A new or current payment link for an order still waiting for payment. */
customer.callbackQuery(/^paylink:(\d+)$/, async (ctx) => {
  if (!ctx.pay) throw new UserError("pay_unavailable");
  const { order } = myOrder(ctx, matchId(ctx));
  if (order.status !== "awaiting_payment") throw new UserError("pay_not_waiting");
  let url: string;
  try {
    url = await ctx.pay.linkFor(order);
  } catch (err) {
    console.error(`Could not create a payment link for order #${order.id}:`, err);
    throw new UserError("pay_unavailable");
  }
  await ctx.answerCallbackQuery();
  await sendPayLink(ctx, order, url);
});

/** "I have paid": ask Chapa now instead of waiting for the next check. */
customer.callbackQuery(/^paycheck:(\d+)$/, async (ctx) => {
  if (!ctx.pay) throw new UserError("pay_unavailable");
  const { order } = myOrder(ctx, matchId(ctx));
  const outcome = await ctx.pay.checkOrder(order.id).catch((err) => {
    console.error(`Payment check for order #${order.id} failed:`, err);
    return "pending" as const;
  });
  // "paid", "failed" and "late" also send the customer a message from the payment service.
  const key =
    outcome === "paid" || outcome === "already" || outcome === "duplicate"
      ? "pay_already"
      : outcome === "failed"
        ? "pay_failed"
        : outcome === "late"
          ? "pay_late_refund"
          : outcome === "mismatch"
            ? "pay_mismatch"
            : "pay_pending";
  await ctx.answerCallbackQuery({ text: ctx.t(key, { id: order.id }), show_alert: true });
  if (outcome === "paid") await ctx.editMessageReplyMarkup().catch(() => undefined);
});
