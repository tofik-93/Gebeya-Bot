import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { backupNow, msUntilHour } from "../src/backup.js";
import { openDb } from "../src/db/db.js";
import { createRepo } from "../src/db/repo.js";

describe("backups", () => {

  it("names the file by the Addis Ababa date and removes old copies", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gebeya-backup-"));
    const db = openDb(join(dir, "gebeya.db"));
    createRepo(db).createShop("Backed up shop", 1);
    const backups = join(dir, "backups");
    await backupNow(db, backups, 2, Date.parse("2026-11-30T12:00:00Z"));
    await backupNow(db, backups, 2, Date.parse("2026-12-01T12:00:00Z"));
    // 22:30 UTC on 1 Dec is already 2 Dec in Addis Ababa.
    const file = await backupNow(db, backups, 2, Date.parse("2026-12-01T22:30:00Z"));

    expect(file.endsWith("gebeya-2026-12-02.db")).toBe(true);
    expect(readdirSync(backups).sort()).toEqual(["gebeya-2026-12-01.db", "gebeya-2026-12-02.db"]);
    const copy = new Database(file, { readonly: true });
    expect(copy.prepare("SELECT name FROM shops").get()).toEqual({ name: "Backed up shop" });
    copy.close();
    db.close();
  });

  it("schedules the next run at the given hour, Addis Ababa time", () => {
    // 01:00 in Addis (22:00 UTC) → 03:00 is 2 hours away.
    expect(msUntilHour(3, Date.parse("2026-12-03T22:00:00Z"))).toBe(2 * 3600_000);
    // 04:00 in Addis → next 03:00 is 23 hours away.
    expect(msUntilHour(3, Date.parse("2026-12-04T01:00:00Z"))).toBe(23 * 3600_000);
  });
});
