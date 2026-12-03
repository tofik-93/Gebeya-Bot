import { Bot, GrammyError, HttpError, session } from "grammy";
import { config } from "./config.js";
import { openDb } from "./db/db.js";
import { createRepo } from "./db/repo.js";
import { UserError } from "./errors.js";
import { customer } from "./handlers/customer.js";
import { operator } from "./handlers/operator.js";
import { owner } from "./handlers/owner.js";
import { isOperator } from "./middleware/auth.js";
import { type BotContext, initialSession, resetFlow, type SessionData, SqliteSessionStorage } from "./session.js";

if (!config.botToken) {
  console.error("BOT_TOKEN is missing. Copy .env.example to .env and fill it in.");
  process.exit(1);
}
if (config.operatorIds.size === 0) console.warn("OPERATOR_IDS is empty: nobody can add shops.");

const db = openDb(config.dbPath);
const repo = createRepo(db);
const bot = new Bot<BotContext>(config.botToken);

// The bot only works in private chats.
const pm = bot.chatType("private");

pm.use(async (ctx, next) => {
  ctx.repo = repo;
  await next();
});
pm.use(session({ initial: initialSession, storage: new SqliteSessionStorage<SessionData>(db) }));

// Show UserError messages to the user instead of failing silently (FR16).
pm.use(async (ctx, next) => {
  try {
    await next();
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    // If the button press was already answered, Telegram refuses a second answer: send a message instead.
    const shown =
      ctx.callbackQuery !== undefined &&
      (await ctx.answerCallbackQuery({ text: err.message, show_alert: true }).then(
        () => true,
        () => false,
      ));
    if (!shown) await ctx.reply(err.message);
  }
});

pm.command("cancel", async (ctx) => {
  resetFlow(ctx.session);
  await ctx.reply("Cancelled.", { reply_markup: { remove_keyboard: true } });
});

pm.command("help", async (ctx) => {
  const lines = [
    "<b>Customers</b>",
    "/start — choose a shop",
    "/menu — the shop's menu",
    "/cart — your cart",
    "/orders — track your orders",
    "/cancel — stop what you are doing",
    "",
    "<b>Shop owners</b>",
    "/myshop — manage products, orders and reports",
  ];
  if (isOperator(ctx)) {
    lines.push("", "<b>Operators</b>", "/addshop Name | owner id — add a shop", "/shops — list shops, switch on/off", "/report [today|7d|month|lastmonth] — sales of all shops");
  }
  await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
});

pm.use(operator);
pm.use(owner);
pm.use(customer);

// Anything not handled above.
pm.on("callback_query:data", (ctx) => ctx.answerCallbackQuery("This button is no longer active."));
pm.on("message", (ctx) => ctx.reply("Use /start to see the shops, or /help for all commands."));

bot.catch((err) => {
  const e = err.error;
  console.error(`Error while handling update ${err.ctx.update.update_id}:`);
  if (e instanceof GrammyError) console.error("Telegram error:", e.description);
  else if (e instanceof HttpError) console.error("Network error:", e);
  else console.error(e);
});

try {
  await bot.init();
} catch (err) {
  const reason = err instanceof GrammyError && err.error_code === 401 ? "BOT_TOKEN is not valid." : String(err);
  console.error(`Could not connect to Telegram: ${reason}`);
  process.exit(1);
}

await bot.api.setMyCommands([
  { command: "start", description: "Choose a shop" },
  { command: "menu", description: "Shop menu" },
  { command: "cart", description: "Your cart" },
  { command: "orders", description: "Track your orders" },
  { command: "myshop", description: "Manage your shop (owners)" },
  { command: "cancel", description: "Cancel the current step" },
  { command: "help", description: "Help" },
]);

const stop = () => {
  bot.stop();
  db.close();
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

await bot.start({ onStart: (me) => console.log(`@${me.username} is running`) });
