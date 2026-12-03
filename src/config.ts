import "dotenv/config";

function parseIds(raw: string | undefined): Set<number> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s))
      .map(Number),
  );
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export const config = {
  botToken: process.env.BOT_TOKEN ?? "",
  operatorIds: parseIds(process.env.OPERATOR_IDS),
  dbPath: process.env.DB_PATH || "data/gebeya.db",

  // Online payment (Chapa). Leave CHAPA_SECRET_KEY empty to offer cash on delivery only.
  chapaSecretKey: process.env.CHAPA_SECRET_KEY?.trim() ?? "",
  /** The "secret hash" set in Chapa's dashboard webhook settings. */
  chapaWebhookSecret: process.env.CHAPA_WEBHOOK_SECRET?.trim() ?? "",
  /** Public HTTPS address of this bot's web server (for Chapa's callback/webhook). Optional. */
  publicUrl: (process.env.PUBLIC_URL ?? "").trim().replace(/\/+$/, ""),
  port: positiveInt(process.env.PORT, 3000),
  paymentTimeoutMin: positiveInt(process.env.PAYMENT_TIMEOUT_MIN, 30),
};
