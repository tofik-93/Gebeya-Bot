// Nightly database backups. SQLite's online backup copies a consistent snapshot while the bot keeps running.
// Files go to <data dir>/backups/gebeya-YYYY-MM-DD.db; the newest KEEP files are kept.
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DB } from "./db/db.js";

const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;
const FILE = /^gebeya-\d{4}-\d{2}-\d{2}\.db$/;

export interface BackupOptions {
  /** Folder for backups. Default: "backups" next to the database file. */
  dir: string;
  /** How many daily backups to keep. */
  keep: number;
  /** Hour of the day (Addis Ababa time) to run. */
  hour: number;
}

export function defaultBackupDir(dbPath: string): string {
  return join(dirname(dbPath), "backups");
}

/** Today's date in Addis Ababa, YYYY-MM-DD. */
function addisDate(now: number): string {
  return new Date(now + ADDIS_OFFSET_MS).toISOString().slice(0, 10);
}

/** Writes one backup now and removes old ones. Returns the file written. */
export async function backupNow(db: DB, dir: string, keep: number, now = Date.now()): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `gebeya-${addisDate(now)}.db`);
  await db.backup(file);
  const old = readdirSync(dir)
    .filter((f) => FILE.test(f))
    .sort()
    .reverse()
    .slice(keep);
  for (const f of old) rmSync(join(dir, f), { force: true });
  return file;
}

/** Milliseconds until the next occurrence of `hour`:00 in Addis Ababa. */
export function msUntilHour(hour: number, now = Date.now()): number {
  const local = new Date(now + ADDIS_OFFSET_MS);
  let next = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour) - ADDIS_OFFSET_MS;
  if (next <= now) next += 24 * 60 * 60 * 1000;
  return next - now;
}

/** Runs a backup every day at the given hour. Returns a function that stops it. */
export function scheduleBackups(db: DB, o: BackupOptions): () => void {
  let timer: NodeJS.Timeout;
  const plan = () => {
    timer = setTimeout(async () => {
      try {
        const file = await backupNow(db, o.dir, o.keep);
        console.log(`Database backup written: ${file}`);
      } catch (err) {
        console.error("Database backup failed:", err);
      }
      plan();
    }, msUntilHour(o.hour));
  };
  plan();
  return () => clearTimeout(timer);
}
