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

export const config = {
  botToken: process.env.BOT_TOKEN ?? "",
  operatorIds: parseIds(process.env.OPERATOR_IDS),
  dbPath: process.env.DB_PATH || "data/gebeya.db",
};
