// Customer features: FR1 menu, FR2 products, FR3 cart, FR4 delivery details, FR5 confirmation.
// FR6 (order result) is sent from the owner handlers through notify.ts.
import { Composer } from "grammy";
import type { Shop } from "../db/repo.js";
import { cartTotal } from "../db/repo.js";
import { UserError } from "../errors.js";
import { cartText, customerName, customerOrderText, deliveryText, esc, itemsText, money } from "../format.js";
import {
  CANCEL_TEXT,
  cartKb,
  confirmKb,
  customerOrderKb,
  customerOrdersKb,
  locationKb,
  phoneKb,
  productsKb,
  shopListKb,
  shopMenuKb,
} from "../keyboards.js";
import { notifyOwnerCancelled, sendOrderToOwner } from "../notify.js";
import { type BotContext, resetFlow } from "../session.js";
import { matchId, render } from "../ui.js";
import { parseAddress, parseLocation, parsePhone } from "../validate.js";

export const customer = new Composer<BotContext>();

const NO_SHOP = "Please choose a shop first with /start.";

/** The shop the customer is browsing. Throws if none is chosen or it is switched off (FR13). */
function currentShop(ctx: BotContext): Shop {
  const id = ctx.session.shopId;
  const shop = id ? ctx.repo.getShop(id) : undefined;
  if (!shop) throw new UserError(NO_SHOP);
  if (!shop.is_open) throw new UserError(`Sorry, ${shop.name} is closed right now. Please come back later.`);
  return shop;
}

async function showShopList(ctx: BotContext): Promise<void> {
  const shops = ctx.repo.listOpenShops();
  if (shops.length === 0) {
    await render(ctx, "👋 Welcome! There are no open shops right now. Please come back later.");
    return;
  }
  await render(ctx, "👋 Welcome! Choose a shop:", shopListKb(shops));
}

async function showMenu(ctx: BotContext, shop: Shop): Promise<void> {
  const count = ctx.repo.cartCount(ctx.from!.id, shop.id);
  await render(ctx, `🏪 <b>${esc(shop.name)}</b>\n\nWhat would you like to do?`, shopMenuKb(count));
}

async function showProducts(ctx: BotContext): Promise<void> {
  const shop = currentShop(ctx);
  const products = ctx.repo.listProducts(shop.id, true);
  const count = ctx.repo.cartCount(ctx.from!.id, shop.id);
  const text =
    products.length === 0
      ? `🛍 <b>${esc(shop.name)}</b>\n\nNo products are available right now.`
      : `🛍 <b>${esc(shop.name)}</b>\n\nTap a product to add one to your cart.`;
  await render(ctx, text, productsKb(products, count));
}

async function showCart(ctx: BotContext): Promise<void> {
  const shop = currentShop(ctx);
  const lines = ctx.repo.getCart(ctx.from!.id, shop.id);
  await render(ctx, cartText(shop, lines), cartKb(lines));
}

async function selectShop(ctx: BotContext, shopId: number): Promise<void> {
  const shop = ctx.repo.getShop(shopId);
  if (!shop) throw new UserError("This shop does not exist.");
  resetFlow(ctx.session);
  ctx.session.shopId = shop.id;
  currentShop(ctx); // throws if closed
  await showMenu(ctx, shop);
}

// ---------- FR1: start and menu ----------
customer.command("start", async (ctx) => {
  resetFlow(ctx.session);
  const m = /^shop_(\d+)$/.exec(ctx.match.trim());
  if (m) return selectShop(ctx, Number(m[1]));
  const id = ctx.session.shopId;
  const shop = id ? ctx.repo.getShop(id) : undefined;
  if (shop?.is_open) return showMenu(ctx, shop);
  return showShopList(ctx);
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
  await showProducts(ctx);
});

// ---------- FR3: cart ----------
customer.command("cart", showCart);
customer.callbackQuery("cart", async (ctx) => {
  await ctx.answerCallbackQuery();
  await showCart(ctx);
});
customer.callbackQuery("noop", (ctx) => ctx.answerCallbackQuery());

/** Loads a product that belongs to the shop being browsed. */
function shopProduct(ctx: BotContext) {
  const shop = currentShop(ctx);
  const product = ctx.repo.getProduct(matchId(ctx));
  if (!product || product.shop_id !== shop.id) throw new UserError("This menu is out of date. Please open /menu again.");
  return { shop, product };
}

customer.callbackQuery(/^add:(\d+)$/, async (ctx) => {
  const { product } = shopProduct(ctx);
  const qty = ctx.repo.changeQty(ctx.from.id, product, +1);
  await ctx.answerCallbackQuery(`Added ${product.name} (${qty} in cart)`);
  await showProducts(ctx);
});

customer.callbackQuery(/^(inc|dec):(\d+)$/, async (ctx) => {
  const delta = ctx.match[1] === "inc" ? +1 : -1;
  const shop = currentShop(ctx);
  const product = ctx.repo.getProduct(Number(ctx.match[2]));
  if (!product || product.shop_id !== shop.id) throw new UserError("This cart is out of date. Please open /cart again.");
  const qty = ctx.repo.changeQty(ctx.from.id, product, delta);
  await ctx.answerCallbackQuery(qty === 0 ? `Removed ${product.name}` : `${product.name}: ${qty}`);
  await showCart(ctx);
});

customer.callbackQuery(/^rm:(\d+)$/, async (ctx) => {
  ctx.repo.removeFromCart(ctx.from.id, matchId(ctx));
  await ctx.answerCallbackQuery("Removed");
  await showCart(ctx);
});

// ---------- FR4: delivery details ----------
customer.callbackQuery("checkout", async (ctx) => {
  const shop = currentShop(ctx);
  const lines = ctx.repo.getCart(ctx.from.id, shop.id);
  if (lines.length === 0) throw new UserError("Your cart is empty.");
  if (lines.some((l) => !l.is_available)) throw new UserError("Please remove items that are not available first.");
  await ctx.answerCallbackQuery();
  ctx.session.step = "checkout_phone";
  ctx.session.checkout = {};
  await ctx.reply("📞 Please share your phone number so the shop can call you.\nTap the button below or type it.", {
    reply_markup: phoneKb(),
  });
});

async function cancelCheckout(ctx: BotContext): Promise<void> {
  resetFlow(ctx.session);
  await ctx.reply("Checkout cancelled. Your cart is kept.", { reply_markup: { remove_keyboard: true } });
}

async function askLocation(ctx: BotContext, phone: string): Promise<void> {
  ctx.session.checkout = { ...ctx.session.checkout, phone };
  ctx.session.step = "checkout_location";
  await ctx.reply("📍 Now send your delivery location with the button below, or type your address.", {
    reply_markup: locationKb(),
  });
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
  if (text === CANCEL_TEXT) return cancelCheckout(ctx);
  if (step === "checkout_phone") return askLocation(ctx, parsePhone(text));
  if (step === "checkout_location") {
    ctx.session.checkout = { ...ctx.session.checkout, addressText: parseAddress(text), lat: undefined, lng: undefined };
    return showSummary(ctx);
  }
  await ctx.reply("Please use the ✅ Confirm or ❌ Cancel button above.");
});

// ---------- FR5: review and confirm ----------
async function showSummary(ctx: BotContext): Promise<void> {
  const shop = currentShop(ctx);
  const lines = ctx.repo.getCart(ctx.from!.id, shop.id).filter((l) => l.is_available);
  if (lines.length === 0) {
    resetFlow(ctx.session);
    throw new UserError("Your cart is empty.");
  }
  ctx.session.step = "checkout_confirm";
  const c = ctx.session.checkout ?? {};
  await ctx.reply("Thanks! Here is your order:", { reply_markup: { remove_keyboard: true } });
  const items = lines.map((l) => ({ name: l.name, qty: l.qty, unit_price_cents: l.price_cents }));
  const text = [
    `🧾 <b>Order summary — ${esc(shop.name)}</b>`,
    "",
    itemsText(items),
    "",
    `<b>Total: ${money(cartTotal(lines))}</b>`,
    "",
    `📞 ${esc(c.phone ?? "")}`,
    deliveryText(c),
    "",
    "Confirm to send this order to the shop.",
  ].join("\n");
  await ctx.reply(text, { parse_mode: "HTML", reply_markup: confirmKb(), link_preview_options: { is_disabled: true } });
}

customer.callbackQuery("cancel_checkout", async (ctx) => {
  await ctx.answerCallbackQuery("Cancelled");
  await ctx.editMessageReplyMarkup().catch(() => undefined);
  await cancelCheckout(ctx);
});

customer.callbackQuery("confirm", async (ctx) => {
  const c = ctx.session.checkout;
  if (ctx.session.step !== "checkout_confirm" || !c?.phone) {
    throw new UserError("This order summary is out of date. Open /cart to check out again.");
  }
  const shop = currentShop(ctx);
  const order = ctx.repo.placeOrder({
    shopId: shop.id,
    customerId: ctx.from.id,
    customerName: customerName(ctx.from),
    phone: c.phone,
    lat: c.lat,
    lng: c.lng,
    addressText: c.addressText,
  });
  resetFlow(ctx.session);
  await ctx.answerCallbackQuery("Order sent!");
  await ctx.editMessageReplyMarkup().catch(() => undefined);
  await ctx.reply(
    `✅ Order #${order.id} was sent to <b>${esc(shop.name)}</b>.\nYou will get a message when the shop accepts or rejects it.`,
    { parse_mode: "HTML", reply_markup: customerOrderKb(order) },
  );
  await sendOrderToOwner(ctx.api, ctx.repo, shop, order);
});

// ---------- order tracking ----------
async function showMyOrders(ctx: BotContext): Promise<void> {
  const orders = ctx.repo.listCustomerOrders(ctx.from!.id, 10);
  const text =
    orders.length === 0
      ? "📦 You have no orders yet."
      : "📦 <b>Your recent orders</b>\n\nTap an order to see where it is.";
  await render(ctx, text, customerOrdersKb(orders));
}

/** Loads an order that belongs to the user pressing the button. */
function myOrder(ctx: BotContext, orderId: number) {
  const order = ctx.repo.getOrder(orderId);
  if (!order || order.customer_tg_id !== ctx.from!.id) throw new UserError("Order not found.");
  return { order, shop: ctx.repo.getShop(order.shop_id)! };
}

async function showOrder(ctx: BotContext, orderId: number): Promise<void> {
  const { order, shop } = myOrder(ctx, orderId);
  const text = customerOrderText(shop.name, order, ctx.repo.getOrderItems(order.id), ctx.repo.getOrderEvents(order.id));
  await render(ctx, text, customerOrderKb(order));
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
  const { shop } = myOrder(ctx, matchId(ctx));
  const cancelled = ctx.repo.transitionOrder(matchId(ctx), "cancelled", ctx.from.id);
  if (!cancelled) throw new UserError("This order can no longer be cancelled: the shop has already handled it.");
  await ctx.answerCallbackQuery("Order cancelled");
  await showOrder(ctx, cancelled.id);
  await notifyOwnerCancelled(ctx.api, shop, cancelled);
});
