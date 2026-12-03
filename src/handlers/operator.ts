// Operator features: FR12 shop setup, FR13 shop on/off.
import { Composer } from "grammy";
import { esc } from "../format.js";
import { operatorShopsKb } from "../keyboards.js";
import { assertOperator } from "../middleware/auth.js";
import type { BotContext } from "../session.js";
import { matchId, render } from "../ui.js";
import { parseAddShop } from "../validate.js";
import { allShopsReportText, isPeriod, periodRange, PERIODS } from "../reports.js";

export const operator = new Composer<BotContext>();

function shopLink(ctx: BotContext, shopId: number): string {
  return `https://t.me/${ctx.me.username}?start=shop_${shopId}`;
}

async function showShops(ctx: BotContext): Promise<void> {
  const shops = ctx.repo.listShops();
  if (shops.length === 0) {
    await render(ctx, "No shops yet. Add one with:\n/addshop Shop name | owner Telegram id");
    return;
  }
  const lines = shops.map(
    (s) =>
      `${s.is_open ? "🟢" : "🔴"} <b>#${s.id} ${esc(s.name)}</b> — owner <code>${s.owner_tg_id}</code>\n${shopLink(ctx, s.id)}`,
  );
  await render(ctx, `🏪 <b>Shops</b>\n\n${lines.join("\n\n")}\n\nTap a shop to switch it on or off.`, operatorShopsKb(shops));
}

// FR12
operator.command("addshop", async (ctx) => {
  assertOperator(ctx);
  const { name, ownerId } = parseAddShop(ctx.match);
  const shop = ctx.repo.createShop(name, ownerId);
  const link = shopLink(ctx, shop.id);
  await ctx.reply(
    `✅ Shop <b>#${shop.id} ${esc(shop.name)}</b> created for owner <code>${ownerId}</code>.\n\nCustomer link:\n${link}`,
    { parse_mode: "HTML", link_preview_options: { is_disabled: true } },
  );
  try {
    await ctx.api.sendMessage(
      ownerId,
      `🎉 You are now the owner of <b>${esc(shop.name)}</b>.\nUse /myshop to add products and manage orders.\n\nShare this link with your customers:\n${link}`,
      { parse_mode: "HTML", link_preview_options: { is_disabled: true } },
    );
  } catch {
    await ctx.reply(
      "⚠️ I could not message the owner. Ask them to open this bot and press Start, otherwise they will not receive orders.",
    );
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
    await ctx.answerCallbackQuery("Shop not found");
    return;
  }
  ctx.repo.setShopOpen(shop.id, !shop.is_open);
  await ctx.answerCallbackQuery(`${shop.name} is now ${shop.is_open ? "closed" : "open"}`);
  await showShops(ctx);
});

// Sales report across all shops: /report [today|7d|month|lastmonth]
operator.command("report", async (ctx) => {
  assertOperator(ctx);
  const arg = ctx.match.trim() || "today";
  if (!isPeriod(arg)) {
    await ctx.reply(`Usage: /report [${PERIODS.join("|")}]`);
    return;
  }
  await ctx.reply(allShopsReportText(arg, ctx.repo.reportAllShops(periodRange(arg))), { parse_mode: "HTML" });
});
