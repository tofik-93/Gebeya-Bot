import { Bot, GrammyError, HttpError, session } from "grammy";
import { config } from "./config.js";
import { openDb } from "./db/db.js";
import { createRepo } from "./db/repo.js";
import { UserError } from "./errors.js";
import { customer } from "./handlers/customer.js";
import { operator } from "./handlers/operator.js";
import { owner } from "./handlers/owner.js";
import { guessLang, type Lang, LANGS, translator } from "./i18n/index.js";
import { isOperator } from "./middleware/auth.js";
import { createChapa } from "./payments/chapa.js";
import { createPaymentService, type PaymentService } from "./payments/service.js";
import { startServer } from "./server.js";
import { defaultBackupDir, scheduleBackups } from "./backup.js";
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

// Online payment is switched on by CHAPA_SECRET_KEY; it is created once the bot's username is known.
let pay: PaymentService | undefined;

// Database access and the user's language: their saved choice, else a guess from their Telegram app.
pm.use(async (ctx, next) => {
  ctx.repo = repo;
  ctx.pay = pay;
  ctx.t = translator(repo.getUserLang(ctx.from.id) ?? guessLang(ctx.from.language_code));
  await next();
});
pm.use(session({ initial: initialSession, storage: new SqliteSessionStorage<SessionData>(db) }));

// Show UserError messages to the user, in their language, instead of failing silently (FR16).
pm.use(async (ctx, next) => {
  try {
    await next();
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    const text = ctx.t(err.key, err.params);
    // If the button press was already answered, Telegram refuses a second answer: send a message instead.
    const shown =
      ctx.callbackQuery !== undefined &&
      (await ctx.answerCallbackQuery({ text, show_alert: true }).then(
        () => true,
        () => false,
      ));
    if (!shown) await ctx.reply(text);
  }
});

pm.command("cancel", async (ctx) => {
  resetFlow(ctx.session);
  await ctx.reply(ctx.t("cancelled"), { reply_markup: { remove_keyboard: true } });
});

pm.command("help", async (ctx) => {
  const blocks = [ctx.t("help_customers"), ctx.t("help_owners")];
  if (isOperator(ctx)) blocks.push(ctx.t("help_operators"));
  await ctx.reply(blocks.join("\n\n"), { parse_mode: "HTML" });
});

pm.use(operator);
pm.use(owner);
pm.use(customer);

// Anything not handled above.
pm.on("callback_query:data", (ctx) => ctx.answerCallbackQuery(ctx.t("unknown_button")));
pm.on("message", (ctx) => ctx.reply(ctx.t("fallback")));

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

if (config.chapaSecretKey) {
  pay = createPaymentService({
    api: bot.api,
    repo,
    chapa: createChapa(config.chapaSecretKey),
    botUsername: bot.botInfo.username ?? "",
    publicUrl: config.publicUrl || undefined,
    timeoutMin: config.paymentTimeoutMin,
    operatorIds: config.operatorIds,
  });
  const mode = config.chapaSecretKey.includes("_TEST") ? "TEST mode" : "LIVE mode";
  console.log(`Online payment with Chapa is on (${mode}).`);
  if (!config.publicUrl) console.log("PUBLIC_URL is not set: payments are confirmed by checking Chapa every minute.");
} else {
  console.log("CHAPA_SECRET_KEY is not set: only cash on delivery is offered.");
}

// The command menu, in each language. Telegram picks the list matching the user's app language.
function commandsFor(lang: Lang) {
  const t = translator(lang);
  return [
    { command: "start", description: t("cmd_start") },
    { command: "menu", description: t("cmd_menu") },
    { command: "search", description: t("cmd_search") },
    { command: "cart", description: t("cmd_cart") },
    { command: "orders", description: t("cmd_orders") },
    { command: "credit", description: t("cmd_credit") },
    { command: "myshop", description: t("cmd_myshop") },
    { command: "language", description: t("cmd_language") },
    { command: "cancel", description: t("cmd_cancel") },
    { command: "help", description: t("cmd_help") },
  ];
}
await bot.api.setMyCommands(commandsFor("en"));
for (const lang of LANGS) {
  if (lang !== "en") await bot.api.setMyCommands(commandsFor(lang), { language_code: lang });
}

// Payment checks every minute, and the web server for Chapa's webhook/callback when there is a public URL.
const stopJobs = pay?.startJobs();
const server =
  pay && config.publicUrl
    ? startServer({
        port: config.port,
        webhookSecret: config.chapaWebhookSecret || undefined,
        onTxRef: (txRef) => {
          pay!.confirm(txRef).catch((err) => console.error(`Payment check ${txRef} failed:`, err));
        },
      })
    : undefined;
if (server && !config.chapaWebhookSecret) {
  console.warn("CHAPA_WEBHOOK_SECRET is not set: webhook signatures are not checked (payments are still verified with Chapa).");
}

// Nightly database backup.
const stopBackups =
  config.backupKeep > 0
    ? scheduleBackups(db, {
        dir: config.backupDir || defaultBackupDir(config.dbPath),
        keep: config.backupKeep,
        hour: config.backupHour,
      })
    : undefined;
if (stopBackups) console.log(`Daily database backup at ${config.backupHour}:00 (Addis Ababa), keeping ${config.backupKeep}.`);

const stop = () => {
  stopBackups?.();
  stopJobs?.();
  server?.close();
  bot.stop();
  db.close();
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

await bot.start({ onStart: (me) => console.log(`@${me.username} is running`) });
