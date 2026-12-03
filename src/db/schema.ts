// The v1 schema. It is migration step 1 in migrations.ts: do not edit it, add a new migration instead.
// FR14: all shops, products and orders are stored in SQLite.
// Money is stored as integer cents (santim) to avoid floating-point errors.
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS shops (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT    NOT NULL,
  owner_tg_id  INTEGER NOT NULL,
  is_open      INTEGER NOT NULL DEFAULT 1 CHECK (is_open IN (0, 1)),
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_shops_owner ON shops(owner_tg_id);

CREATE TABLE IF NOT EXISTS products (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id       INTEGER NOT NULL REFERENCES shops(id),
  name          TEXT    NOT NULL,
  price_cents   INTEGER NOT NULL CHECK (price_cents > 0),
  is_available  INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0, 1)),
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_products_shop ON products(shop_id);

CREATE TABLE IF NOT EXISTS cart_items (
  user_tg_id  INTEGER NOT NULL,
  shop_id     INTEGER NOT NULL REFERENCES shops(id),
  product_id  INTEGER NOT NULL REFERENCES products(id),
  qty         INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 99),
  PRIMARY KEY (user_tg_id, product_id)
);

CREATE TABLE IF NOT EXISTS orders (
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
                  CHECK (status IN ('pending', 'accepted', 'rejected', 'done', 'cancelled')),
  created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  CHECK ((lat IS NOT NULL AND lng IS NOT NULL) OR address_text IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_orders_shop_status ON orders(shop_id, status);

CREATE TABLE IF NOT EXISTS order_items (
  order_id          INTEGER NOT NULL REFERENCES orders(id),
  product_id        INTEGER NOT NULL REFERENCES products(id),
  name              TEXT    NOT NULL,
  unit_price_cents  INTEGER NOT NULL,
  qty               INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 99),
  PRIMARY KEY (order_id, product_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
`;
