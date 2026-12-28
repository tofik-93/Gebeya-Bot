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

  // 3 — stock counts. NULL stock = not tracked (v1 behaviour).
  // order_items.stock_taken records whether the order took stock, so only that is given back.
  `
  ALTER TABLE products ADD COLUMN stock INTEGER CHECK (stock IS NULL OR stock >= 0);
  ALTER TABLE order_items ADD COLUMN stock_taken INTEGER NOT NULL DEFAULT 0 CHECK (stock_taken IN (0, 1));
  `,

  // 4 — languages: each user's chosen language
  `
  CREATE TABLE users (
    tg_id       INTEGER PRIMARY KEY,
    lang        TEXT NOT NULL CHECK (lang IN ('en', 'am')),
    first_seen  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,

  // 5 — online payment (Chapa): awaiting_payment status, payment method/status on orders, payments table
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
                    CHECK (status IN ('awaiting_payment', 'pending', 'accepted', 'on_the_way', 'rejected', 'done', 'cancelled')),
    payment_method  TEXT    NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'chapa', 'credit')),
    payment_status  TEXT    NOT NULL DEFAULT 'unpaid'
                    CHECK (payment_status IN ('unpaid', 'pending', 'paid', 'failed', 'refund_due', 'refunded')),
    created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT    NOT NULL DEFAULT (datetime('now')),
    CHECK ((lat IS NOT NULL AND lng IS NOT NULL) OR address_text IS NOT NULL)
  );
  INSERT INTO orders_new (id, shop_id, customer_tg_id, customer_name, phone, lat, lng, address_text, total_cents,
                          status, created_at, updated_at)
    SELECT id, shop_id, customer_tg_id, customer_name, phone, lat, lng, address_text, total_cents,
           status, created_at, updated_at FROM orders;
  DROP TABLE orders;
  ALTER TABLE orders_new RENAME TO orders;
  CREATE INDEX idx_orders_shop_status ON orders(shop_id, status);
  CREATE INDEX idx_orders_shop_created ON orders(shop_id, created_at);
  CREATE INDEX idx_orders_customer ON orders(customer_tg_id, id);
  CREATE INDEX idx_orders_payment_status ON orders(payment_status);

  CREATE TABLE payments (
    tx_ref           TEXT    PRIMARY KEY,
    order_id         INTEGER NOT NULL REFERENCES orders(id),
    amount_cents     INTEGER NOT NULL CHECK (amount_cents > 0),
    currency         TEXT    NOT NULL DEFAULT 'ETB',
    status           TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed')),
    checkout_url     TEXT,
    chapa_reference  TEXT,
    verify_json      TEXT,
    created_at       TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at       TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_payments_order ON payments(order_id, created_at);
  CREATE INDEX idx_payments_status ON payments(status, created_at);
  `,

  // 6 — customer credit ("dubie"): a limit per shop and customer, and a ledger of charges and repayments.
  // The balance is always the sum of the ledger, never a stored number.
  `
  CREATE TABLE credit_accounts (
    shop_id         INTEGER NOT NULL REFERENCES shops(id),
    customer_tg_id  INTEGER NOT NULL,
    customer_name   TEXT    NOT NULL,
    phone           TEXT,
    limit_cents     INTEGER NOT NULL CHECK (limit_cents > 0),
    active          INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT    NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (shop_id, customer_tg_id)
  );

  CREATE TABLE credit_entries (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id         INTEGER NOT NULL,
    customer_tg_id  INTEGER NOT NULL,
    amount_cents    INTEGER NOT NULL CHECK (amount_cents <> 0), -- + charge (owes more), - repayment
    kind            TEXT    NOT NULL CHECK (kind IN ('charge', 'payment', 'adjustment')),
    order_id        INTEGER REFERENCES orders(id),
    note            TEXT,
    created_by      INTEGER,
    created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (shop_id, customer_tg_id) REFERENCES credit_accounts(shop_id, customer_tg_id)
  );
  CREATE INDEX idx_credit_entries_account ON credit_entries(shop_id, customer_tg_id, id);
  CREATE INDEX idx_credit_entries_shop_created ON credit_entries(shop_id, created_at);
  CREATE UNIQUE INDEX idx_credit_entries_order_charge ON credit_entries(order_id) WHERE kind = 'charge';
  `,

  // 7 — product photos, and a delivery fee and minimum order per shop.
  // orders.delivery_fee_cents keeps the fee charged at the time; total_cents includes it.
  `
  ALTER TABLE products ADD COLUMN photo_file_id TEXT;
  ALTER TABLE shops ADD COLUMN delivery_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_cents >= 0);
  ALTER TABLE shops ADD COLUMN min_order_cents INTEGER NOT NULL DEFAULT 0 CHECK (min_order_cents >= 0);
  ALTER TABLE orders ADD COLUMN delivery_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_cents >= 0);
  `,

  // 8 — product categories. NULL = no category.
  `
  ALTER TABLE products ADD COLUMN category TEXT CHECK (category IS NULL OR length(category) BETWEEN 1 AND 32);
  CREATE INDEX idx_products_shop_category ON products(shop_id, category);
  `,

  // 9 — opening hours (Addis Ababa time, minutes from midnight; NULL = open all day)
  // and closed weekdays as digits, 0 = Sunday … 6 = Saturday.
  `
  ALTER TABLE shops ADD COLUMN open_min INTEGER CHECK (open_min IS NULL OR open_min BETWEEN 0 AND 1439);
  ALTER TABLE shops ADD COLUMN close_min INTEGER CHECK (close_min IS NULL OR close_min BETWEEN 0 AND 1439);
  ALTER TABLE shops ADD COLUMN closed_days TEXT NOT NULL DEFAULT '' CHECK (closed_days NOT GLOB '*[^0-6]*');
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
