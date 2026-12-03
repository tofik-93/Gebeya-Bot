// Schema migrations. Each step runs once, in order; PRAGMA user_version stores how many have run.
// Never edit a step that has shipped: add a new one instead.
import type { DB } from "./db.js";
import { SCHEMA } from "./schema.js";

export const MIGRATIONS: string[] = [
  // 1 — v1 schema (shops, products, cart, orders, sessions)
  SCHEMA,

  // 2 — order tracking (on_the_way status, order_events timeline) and report index
  `
  CREATE TABLE orders_new (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id         INTEGER NOT NULL REFERENCES shops(id),
    customer_tg_id  INTEGER NOT NULL,
    customer_name   TEXT    NOT NULL,
    phone           TEXT    NOT NULL,
    lat             REAL,
    lng             REAL,
    address_text    TEXT,
    total_cents     INTEGER NOT NULL CHECK (total_cents > 0),
    status          TEXT    NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'accepted', 'on_the_way', 'rejected', 'done', 'cancelled')),
    created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT    NOT NULL DEFAULT (datetime('now')),
    CHECK ((lat IS NOT NULL AND lng IS NOT NULL) OR address_text IS NOT NULL)
  );
  INSERT INTO orders_new SELECT * FROM orders;
  DROP TABLE orders;
  ALTER TABLE orders_new RENAME TO orders;
  CREATE INDEX idx_orders_shop_status ON orders(shop_id, status);
  CREATE INDEX idx_orders_shop_created ON orders(shop_id, created_at);
  CREATE INDEX idx_orders_customer ON orders(customer_tg_id, id);

  CREATE TABLE order_events (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id  INTEGER NOT NULL REFERENCES orders(id),
    status    TEXT    NOT NULL,
    by_tg_id  INTEGER,
    note      TEXT,
    at        TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_order_events_order ON order_events(order_id, id);

  -- Backfill: when each existing order was placed, and its current status if it has moved on.
  INSERT INTO order_events (order_id, status, by_tg_id, at)
    SELECT id, 'pending', customer_tg_id, created_at FROM orders;
  INSERT INTO order_events (order_id, status, at)
    SELECT id, status, updated_at FROM orders WHERE status <> 'pending';
  `,
];

export function migrate(db: DB): void {
  const current = db.pragma("user_version", { simple: true }) as number;
  if (current >= MIGRATIONS.length) return;

  // Table rebuilds need foreign keys off; this pragma cannot change inside a transaction.
  db.pragma("foreign_keys = OFF");
  try {
    for (let v = current; v < MIGRATIONS.length; v++) {
      db.transaction(() => {
        db.exec(MIGRATIONS[v]);
        db.pragma(`user_version = ${v + 1}`);
      })();
    }
    const problems = db.pragma("foreign_key_check") as unknown[];
    if (problems.length > 0) throw new Error(`Foreign key check failed after migration: ${JSON.stringify(problems)}`);
  } finally {
    db.pragma("foreign_keys = ON");
  }
}
