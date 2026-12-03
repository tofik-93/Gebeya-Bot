// FR15: only a shop's owner may manage its products and orders; only operators manage shops.
import { config } from "../config.js";
import { UserError } from "../errors.js";
import type { Order, Product, Shop } from "../db/repo.js";
import type { BotContext } from "../session.js";

const NOT_ALLOWED = "You are not allowed to do that.";

function userId(ctx: BotContext): number {
  const id = ctx.from?.id;
  if (!id) throw new UserError(NOT_ALLOWED);
  return id;
}

export function isOperator(ctx: BotContext): boolean {
  return ctx.from !== undefined && config.operatorIds.has(ctx.from.id);
}

export function assertOperator(ctx: BotContext): void {
  if (!isOperator(ctx)) throw new UserError(NOT_ALLOWED);
}

export function assertShopOwner(ctx: BotContext, shopId: number): Shop {
  const shop = ctx.repo.getShop(shopId);
  if (!shop || shop.owner_tg_id !== userId(ctx)) throw new UserError(NOT_ALLOWED);
  return shop;
}

export function assertProductOwner(ctx: BotContext, productId: number): { product: Product; shop: Shop } {
  const product = ctx.repo.getProduct(productId);
  if (!product) throw new UserError(NOT_ALLOWED);
  return { product, shop: assertShopOwner(ctx, product.shop_id) };
}

export function assertOrderOwner(ctx: BotContext, orderId: number): { order: Order; shop: Shop } {
  const order = ctx.repo.getOrder(orderId);
  if (!order) throw new UserError(NOT_ALLOWED);
  return { order, shop: assertShopOwner(ctx, order.shop_id) };
}
