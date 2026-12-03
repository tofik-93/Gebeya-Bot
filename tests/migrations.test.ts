import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate, MIGRATIONS } from "../src/db/migrations.js";
import { SCHEMA } from "../src/db/schema.js";
import { createRepo } from "../src/db/repo.js";

/** A database as v1 of the bot left it: v1 schema, user_version 0, some data. */
function v1Database() {
  const db = new Database(":memory:");
  db.exec(SCHEMA);
  db.exec(`
    INSERT INTO shops (id, name, owner_tg_id) VALUES (1, 'Old Shop', 50);
    INSERT INTO products (id, shop_id, name, price_cents) VALUES (1, 1, 'Tea', 1000);
    INSERT INTO orders (id, shop_id, customer_tg_id, customer_name, phone, address_text, total_cents, status, created_at, updated_at)
      VALUES (1, 1, 60, 'Almaz', '0911223344', 'Piassa', 2000, 'accepted', '2026-12-01 08:00:00', '2026-12-01 08:05:00');
    INSERT INTO order_items VALUES (1, 1, 'Tea', 1000, 2);
  `);
  return db;
}

describe("migrations", () => {
  it("upgrades a v1 database and keeps its data", () => {
    const db = v1Database();
    migrate(db);
    expect(db.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);

    const repo = createRepo(db);
    expect(repo.getOrder(1)).toMatchObject({ customer_name: "Almaz", payment_method: "cash", payment_status: "unpaid" });
    expect(repo.getOrderItems(1)).toHaveLength(1);
    expect(repo.getOrderEvents(1).map((e) => e.status)).toEqual(["pending", "accepted"]);

    // The new status is allowed after the table rebuild.
    expect(repo.transitionOrder(1, "on_the_way", 50)!.status).toBe("on_the_way");
  });

  it("is a no-op when run again", () => {
    const db = v1Database();
    migrate(db);
    migrate(db);
    expect(db.prepare("SELECT COUNT(*) AS n FROM order_events").get()).toEqual({ n: 2 });
  });

  it("creates a fresh database from scratch", () => {
    const db = new Database(":memory:");
    migrate(db);
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(createRepo(db).listShops()).toEqual([]);
  });
});
