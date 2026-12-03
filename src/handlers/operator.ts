// Operator features: FR12 shop setup, FR13 shop on/off, and the all-shops sales report.
import { Composer } from "grammy";
import { esc, money } from "../format.js";
import { translator } from "../i18n/index.js";
import { operatorShopsKb, refundsKb } from "../keyboards.js";
import { notifyRefunded } from "../notify.js";
import { assertOperator } from "../middleware/auth.js";
import { allShopsReportText, isPeriod, periodRange, PERIODS } from "../reports.js";
import type { BotContext } from "../session.js";
import { matchId, render } from "../ui.js";
import { parseAddShop } from "../validate.js";

export const operator = new Composer<BotContext>();

function shopLink(ctx: BotContext, shopId: number): string {
  return `https://t.me/${ctx.me.username}?start=shop_${shopId}`;
}

async function showShops(ctx: BotContext): Promise<void> {
  const shops = ctx.repo.listShops();
  if (shops.length === 0) {
    await render(ctx, ctx.t("op_no_shops"));
    return;
  }
  const lines = shops.map((s) =>
    ctx.t("op_shop_line", {
      icon: s.is_open ? "🟢" : "🔴",
      id: s.id,
      name: esc(s.name),
      owner: s.owner_tg_id,
      link: shopLink(ctx, s.id),
    }),
  );
  const text = `${ctx.t("op_shops_title")}\n\n${lines.join("\n\n")}\n\n${ctx.t("op_shops_hint")}`;
  await render(ctx, text, operatorShopsKb(ctx.t, shops));
}

// FR12
operator.command("addshop", async (ctx) => {
  assertOperator(ctx);
  const { name, ownerId } = parseAddShop(ctx.match);
  const shop = ctx.repo.createShop(name, ownerId);
  const link = shopLink(ctx, shop.id);
  await ctx.reply(ctx.t("op_shop_created", { id: shop.id, name: esc(shop.name), owner: ownerId, link }), {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
  });
  // The owner is welcomed in their own language (English until they choose one).
  const ot = translator(ctx.repo.langOf(ownerId));
  try {
    await ctx.api.sendMessage(ownerId, ot("op_owner_welcome", { name: esc(shop.name), link }), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
  } catch {
    await ctx.reply(ctx.t("op_owner_unreachable"));
  }
});

// FR13
operator.command("shops", async (ctx) => {
  assertOperator(ctx);
  await showShops(ctx);
});

operator.callbackQuery(/^stog:(\d+)$/, async (ctx) => {
  assertOperator(ctx);
  const shop = ctx.repo.getShop(matchId(ctx));
  if (!shop) {
    await ctx.answerCallbackQuery(ctx.t("op_shop_not_found"));
    return;
  }
  ctx.repo.setShopOpen(shop.id, !shop.is_open);
  await ctx.answerCallbackQuery(ctx.t(shop.is_open ? "op_shop_now_closed" : "op_shop_now_open", { name: shop.name }));
  await showShops(ctx);
});

// Sales report across all shops: /report [today|7d|month|lastmonth]
operator.command("report", async (ctx) => {
  assertOperator(ctx);
  const arg = ctx.match.trim() || "today";
  if (!isPeriod(arg)) {
    await ctx.reply(ctx.t("op_report_usage", { periods: PERIODS.join("|") }));
    return;
  }
  await ctx.reply(allShopsReportText(ctx.t, arg, ctx.repo.reportAllShops(periodRange(arg))), { parse_mode: "HTML" });
});

// ---------- refunds of online payments ----------
async function showRefunds(ctx: BotContext): Promise<void> {
  const due = ctx.repo.listRefundsDue();
  if (due.length === 0) {
    await render(ctx, ctx.t("op_refunds_none"));
    return;
  }
  const lines = due.map((o) =>
    ctx.t("op_refund_line", {
      id: o.id,
      shop: esc(o.shop_name),
      total: money(o.total_cents, ctx.t.lang),
      ref: esc(o.chapa_reference ?? "-"),
      name: esc(o.customer_name),
      phone: esc(o.phone),
    }),
  );
  await render(ctx, `${ctx.t("op_refunds_title")}\n\n${lines.join("\n\n")}`, refundsKb(ctx.t, due.map((o) => o.id)));
}

operator.command("refunds", async (ctx) => {
  assertOperator(ctx);
  await showRefunds(ctx);
});

operator.callbackQuery(/^refunded:(\d+)$/, async (ctx) => {
  assertOperator(ctx);
  const order = ctx.repo.markRefunded(matchId(ctx));
  if (order) {
    await ctx.answerCallbackQuery(ctx.t("op_marked_refunded", { id: order.id }));
    await notifyRefunded(ctx.api, ctx.repo, order);
  } else {
    await ctx.answerCallbackQuery();
  }
  await showRefunds(ctx);
});
