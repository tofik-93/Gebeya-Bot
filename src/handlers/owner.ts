// Shop owner features: FR8 order decision, FR9 completion, FR10 products, FR11 availability.
// FR7 (order alerts) is sent from notify.ts when a customer confirms.
import { Composer } from "grammy";
import type { OrderStatus, Product, Shop } from "../db/repo.js";
import { UserError } from "../errors.js";
import { esc, money, orderCardText, STATUS_LABEL } from "../format.js";
import { orderActionsKb, ownerMenuKb, ownerOrdersKb, ownerProductsKb, ownerShopsKb, productKb } from "../keyboards.js";
import { assertOrderOwner, assertProductOwner, assertShopOwner } from "../middleware/auth.js";
import { notifyCustomer } from "../notify.js";
import { type BotContext, resetFlow } from "../session.js";
import { matchId, render } from "../ui.js";
import { parseName, parsePrice } from "../validate.js";

export const owner = new Composer<BotContext>();

function shopHeader(shop: Shop): string {
  return `🏪 <b>${esc(shop.name)}</b> — ${shop.is_open ? "🟢 open" : "🔴 closed by operator"}`;
}

async function showOwnerMenu(ctx: BotContext, shop: Shop): Promise<void> {
  const active = ctx.repo.listActiveOrders(shop.id).length;
  await render(ctx, `${shopHeader(shop)}\n\nOpen orders: ${active}\nManage your shop:`, ownerMenuKb(shop));
}

async function showProducts(ctx: BotContext, shop: Shop): Promise<void> {
  const products = ctx.repo.listProducts(shop.id);
  const text =
    products.length === 0
      ? `${shopHeader(shop)}\n\nYou have no products yet. Add your first one!`
      : `${shopHeader(shop)}\n\n📦 Products (✅ available, ⛔ unavailable). Tap one to edit it.`;
  await render(ctx, text, ownerProductsKb(shop, products));
}

async function showProduct(ctx: BotContext, product: Product): Promise<void> {
  const text = [
    `📦 <b>${esc(product.name)}</b>`,
    `Price: ${money(product.price_cents)}`,
    `Status: ${product.is_available ? "✅ available" : "⛔ unavailable (hidden from customers)"}`,
  ].join("\n");
  await render(ctx, text, productKb(product));
}

// ---------- owner menu ----------
owner.command("myshop", async (ctx) => {
  resetFlow(ctx.session);
  const shops = ctx.repo.listShopsByOwner(ctx.from!.id);
  if (shops.length === 0) {
    await ctx.reply("You do not own a shop yet. Ask the operator to add your shop.");
    return;
  }
  if (shops.length === 1) return showOwnerMenu(ctx, shops[0]);
  await ctx.reply("Choose a shop to manage:", { reply_markup: ownerShopsKb(shops) });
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
  await ctx.answerCallbackQuery(product.is_available ? "Marked unavailable" : "Marked available");
  await showProduct(ctx, ctx.repo.getProduct(product.id)!);
});

owner.callbackQuery(/^oadd:(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = "add_name";
  ctx.session.draft = { shopId: shop.id };
  await ctx.reply("➕ New product for <b>" + esc(shop.name) + "</b>\n\nSend the product name (or /cancel).", {
    parse_mode: "HTML",
  });
});

owner.callbackQuery(/^pren:(\d+)$/, async (ctx) => {
  const { product } = assertProductOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = "edit_name";
  ctx.session.draft = { shopId: product.shop_id, productId: product.id };
  await ctx.reply(`✏️ Send the new name for <b>${esc(product.name)}</b> (or /cancel).`, { parse_mode: "HTML" });
});

owner.callbackQuery(/^pprice:(\d+)$/, async (ctx) => {
  const { product } = assertProductOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  resetFlow(ctx.session);
  ctx.session.step = "edit_price";
  ctx.session.draft = { shopId: product.shop_id, productId: product.id };
  await ctx.reply(
    `💰 Current price of <b>${esc(product.name)}</b> is ${money(product.price_cents)}.\nSend the new price in birr (or /cancel).`,
    { parse_mode: "HTML" },
  );
});

owner.on("message:text", async (ctx, next) => {
  const { step, draft } = ctx.session;
  if (!draft || (step !== "add_name" && step !== "add_price" && step !== "edit_name" && step !== "edit_price")) {
    return next();
  }
  const text = ctx.message.text;
  // Ownership is checked again at every step (FR15).
  const shop = assertShopOwner(ctx, draft.shopId);

  if (step === "add_name") {
    draft.name = parseName(text, "Product name");
    ctx.session.step = "add_price";
    await ctx.reply(`Price of <b>${esc(draft.name)}</b> in birr? For example 150 or 150.50.`, { parse_mode: "HTML" });
    return;
  }
  if (step === "add_price") {
    const product = ctx.repo.addProduct(shop.id, draft.name!, parsePrice(text));
    resetFlow(ctx.session);
    await ctx.reply("✅ Product added.");
    return showProduct(ctx, product);
  }

  const { product } = assertProductOwner(ctx, draft.productId!);
  if (step === "edit_name") ctx.repo.renameProduct(product.id, parseName(text, "Product name"));
  else ctx.repo.setProductPrice(product.id, parsePrice(text));
  resetFlow(ctx.session);
  await ctx.reply("✅ Product updated.");
  await showProduct(ctx, ctx.repo.getProduct(product.id)!);
});

// ---------- orders ----------
owner.callbackQuery(/^oorders:(\d+)$/, async (ctx) => {
  const shop = assertShopOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  const orders = ctx.repo.listActiveOrders(shop.id);
  const text =
    orders.length === 0
      ? `${shopHeader(shop)}\n\nNo open orders.`
      : `${shopHeader(shop)}\n\n📋 Open orders (⏳ waiting, ✅ accepted). Tap one to see it.`;
  await render(ctx, text, ownerOrdersKb(shop, orders));
});

owner.callbackQuery(/^oview:(\d+)$/, async (ctx) => {
  const { order, shop } = assertOrderOwner(ctx, matchId(ctx));
  await ctx.answerCallbackQuery();
  await ctx.reply(orderCardText(shop, order, ctx.repo.getOrderItems(order.id)), {
    parse_mode: "HTML",
    reply_markup: orderActionsKb(order),
    link_preview_options: { is_disabled: true },
  });
  if (order.lat != null && order.lng != null) await ctx.replyWithLocation(order.lat, order.lng);
});

const ACTIONS: Record<string, OrderStatus> = { oacc: "accepted", orej: "rejected", odone: "done" };

// FR8 accept / reject, FR9 mark done.
owner.callbackQuery(/^(oacc|orej|odone):(\d+)$/, async (ctx) => {
  const to = ACTIONS[ctx.match[1]];
  const { shop } = assertOrderOwner(ctx, Number(ctx.match[2]));
  const updated = ctx.repo.transitionOrder(Number(ctx.match[2]), to);
  if (!updated) {
    const current = ctx.repo.getOrder(Number(ctx.match[2]))!;
    await ctx.answerCallbackQuery({ text: `Already handled: ${STATUS_LABEL[current.status]}`, show_alert: true });
    await render(ctx, orderCardText(shop, current, ctx.repo.getOrderItems(current.id)), orderActionsKb(current));
    return;
  }
  await ctx.answerCallbackQuery(STATUS_LABEL[updated.status]);
  await render(ctx, orderCardText(shop, updated, ctx.repo.getOrderItems(updated.id)), orderActionsKb(updated));
  await notifyCustomer(ctx.api, shop, updated);
});
