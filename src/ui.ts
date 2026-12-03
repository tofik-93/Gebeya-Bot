import { GrammyError, type InlineKeyboard } from "grammy";
import type { BotContext } from "./session.js";
import { parseId } from "./validate.js";

/** Edits the message a button was pressed on, or sends a new message otherwise. */
export async function render(ctx: BotContext, text: string, keyboard?: InlineKeyboard): Promise<void> {
  const options = { parse_mode: "HTML" as const, reply_markup: keyboard, link_preview_options: { is_disabled: true } };
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.editMessageText(text, options);
      return;
    } catch (err) {
      if (err instanceof GrammyError && err.description.includes("message is not modified")) return;
      if (!(err instanceof GrammyError)) throw err;
      // The old message cannot be edited (too old, or it was a location): fall through and send a new one.
    }
  }
  await ctx.reply(text, options);
}

/** Reads the numeric id from a callback like "add:12". */
export function matchId(ctx: BotContext): number {
  const m = ctx.match;
  return parseId(typeof m === "string" ? m : m?.[1]);
}
