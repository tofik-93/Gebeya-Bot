// SQL for sales reports. Periods are half-open UTC ranges [from, to) in SQLite's datetime format.
import type { DB } from "./db.js";

export interface Range {
  fromUtc: string;
  toUtc: string;
}

export interface StatusTotal {
  status: string;
  count: number;
  cents: number;
}

export interface TopProduct {
  name: string;
  qty: number;
  cents: number;
}

export interface DayTotal {
  day: string; // YYYY-MM-DD in Addis Ababa time
  cents: number;
}

export interface ShopTotal {
  shop_id: number;
  shop_name: string;
  done_count: number;
  cents: number;
}

export interface CsvRow {
  order_id: number;
  created_at: string;
  status: string;
  customer_name: string;
  phone: string;
  product: string;
  qty: number;
  unit_price_cents: number;
  total_cents: number;
}

export function createReportQueries(db: DB) {
  const q = {
    byStatus: db.prepare(`
      SELECT status, COUNT(*) AS count, COALESCE(SUM(total_cents), 0) AS cents
      FROM orders WHERE shop_id = ? AND created_at >= ? AND created_at < ?
      GROUP BY status`),
    topProducts: db.prepare(`
      SELECT oi.name, SUM(oi.qty) AS qty, SUM(oi.qty * oi.unit_price_cents) AS cents
      FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.shop_id = ? AND o.status = 'done' AND o.created_at >= ? AND o.created_at < ?
      GROUP BY oi.product_id ORDER BY cents DESC, qty DESC LIMIT ?`),
    byDay: db.prepare(`
      SELECT date(created_at, '+3 hours') AS day, SUM(total_cents) AS cents
      FROM orders WHERE shop_id = ? AND status = 'done' AND created_at >= ? AND created_at < ?
      GROUP BY day ORDER BY day`),
    allShops: db.prepare(`
      SELECT s.id AS shop_id, s.name AS shop_name,
             COALESCE(SUM(o.status = 'done'), 0) AS done_count,
             COALESCE(SUM(CASE WHEN o.status = 'done' THEN o.total_cents END), 0) AS cents
      FROM shops s
      LEFT JOIN orders o ON o.shop_id = s.id AND o.created_at >= ? AND o.created_at < ?
      GROUP BY s.id ORDER BY cents DESC, s.id`),
    creditSold: db.prepare(`
      SELECT COALESCE(SUM(total_cents), 0) AS cents FROM orders
      WHERE shop_id = ? AND status = 'done' AND payment_method = 'credit' AND created_at >= ? AND created_at < ?`),
    creditCollected: db.prepare(`
      SELECT COALESCE(-SUM(amount_cents), 0) AS cents FROM credit_entries
      WHERE shop_id = ? AND kind = 'payment' AND created_at >= ? AND created_at < ?`),
    csvRows: db.prepare(`
      SELECT o.id AS order_id, o.created_at, o.status, o.customer_name, o.phone,
             oi.name AS product, oi.qty, oi.unit_price_cents, o.total_cents
      FROM orders o JOIN order_items oi ON oi.order_id = o.id
      WHERE o.shop_id = ? AND o.created_at >= ? AND o.created_at < ?
      ORDER BY o.id, oi.name`),
  };

  return {
    reportByStatus(shopId: number, r: Range): StatusTotal[] {
      return q.byStatus.all(shopId, r.fromUtc, r.toUtc) as StatusTotal[];
    },
    reportTopProducts(shopId: number, r: Range, limit = 5): TopProduct[] {
      return q.topProducts.all(shopId, r.fromUtc, r.toUtc, limit) as TopProduct[];
    },
    reportByDay(shopId: number, r: Range): DayTotal[] {
      return q.byDay.all(shopId, r.fromUtc, r.toUtc) as DayTotal[];
    },
    reportAllShops(r: Range): ShopTotal[] {
      return q.allShops.all(r.fromUtc, r.toUtc) as ShopTotal[];
    },
    /** Completed orders sold on credit, and repayments received, in the period. */
    reportCredit(shopId: number, r: Range): { soldCents: number; collectedCents: number } {
      return {
        soldCents: (q.creditSold.get(shopId, r.fromUtc, r.toUtc) as { cents: number }).cents,
        collectedCents: (q.creditCollected.get(shopId, r.fromUtc, r.toUtc) as { cents: number }).cents,
      };
    },
    reportCsvRows(shopId: number, r: Range): CsvRow[] {
      return q.csvRows.all(shopId, r.fromUtc, r.toUtc) as CsvRow[];
    },
  };
}
