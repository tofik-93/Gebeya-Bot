// Sales reports: periods in Addis Ababa time (UTC+3, no daylight saving), text and CSV output.
import type { Repo, Shop } from "./db/repo.js";
import type { DayTotal, Range, ShopTotal, StatusTotal, TopProduct } from "./db/reports.js";
import { addisTime, esc, money } from "./format.js";

export const PERIODS = ["today", "7d", "month", "lastmonth"] as const;
export type Period = (typeof PERIODS)[number];

export const PERIOD_LABEL: Record<Period, string> = {
  today: "Today",
  "7d": "Last 7 days",
  month: "This month",
  lastmonth: "Last month",
};

const OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isPeriod(value: string): value is Period {
  return (PERIODS as readonly string[]).includes(value);
}

/** Formats a UTC instant the way SQLite's datetime('now') does: "YYYY-MM-DD HH:MM:SS". */
export function sqlUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

/** The UTC range covered by a period, using local days and months in Addis Ababa. */
export function periodRange(period: Period, now = new Date()): Range & { days: string[] } {
  const local = new Date(now.getTime() + OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const startOfToday = Date.UTC(y, m, local.getUTCDate()) - OFFSET_MS;

  let from: number;
  let to: number;
  switch (period) {
    case "today":
      [from, to] = [startOfToday, startOfToday + DAY_MS];
      break;
    case "7d":
      [from, to] = [startOfToday - 6 * DAY_MS, startOfToday + DAY_MS];
      break;
    case "month":
      [from, to] = [Date.UTC(y, m, 1) - OFFSET_MS, Date.UTC(y, m + 1, 1) - OFFSET_MS];
      break;
    case "lastmonth":
      [from, to] = [Date.UTC(y, m - 1, 1) - OFFSET_MS, Date.UTC(y, m, 1) - OFFSET_MS];
      break;
  }
  const days: string[] = [];
  for (let t = from; t < to; t += DAY_MS) days.push(new Date(t + OFFSET_MS).toISOString().slice(0, 10));
  return { fromUtc: sqlUtc(from), toUtc: sqlUtc(to), days };
}

export interface ShopReport {
  doneCount: number;
  revenueCents: number;
  openCount: number;
  openCents: number;
  rejectedCount: number;
  cancelledCount: number;
  top: TopProduct[];
  daily: DayTotal[];
}

export function summarize(statuses: StatusTotal[]): Omit<ShopReport, "top" | "daily"> {
  const get = (...names: string[]) => statuses.filter((s) => names.includes(s.status));
  const sum = (rows: StatusTotal[], key: "count" | "cents") => rows.reduce((n, r) => n + r[key], 0);
  const done = get("done");
  const open = get("pending", "accepted", "on_the_way");
  return {
    doneCount: sum(done, "count"),
    revenueCents: sum(done, "cents"),
    openCount: sum(open, "count"),
    openCents: sum(open, "cents"),
    rejectedCount: sum(get("rejected"), "count"),
    cancelledCount: sum(get("cancelled"), "count"),
  };
}

export function buildShopReport(repo: Repo, shopId: number, period: Period, now = new Date()): ShopReport {
  const range = periodRange(period, now);
  const byDay = new Map(repo.reportByDay(shopId, range).map((d) => [d.day, d.cents]));
  return {
    ...summarize(repo.reportByStatus(shopId, range)),
    top: repo.reportTopProducts(shopId, range),
    daily: period === "7d" ? range.days.map((day) => ({ day, cents: byDay.get(day) ?? 0 })) : [],
  };
}

function bar(value: number, max: number, width = 10): string {
  if (max <= 0 || value <= 0) return "▁";
  return "▇".repeat(Math.max(1, Math.round((value / max) * width)));
}

function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export function shopReportText(shop: Shop, period: Period, r: ShopReport): string {
  const lines = [
    `📊 <b>${esc(shop.name)} — ${PERIOD_LABEL[period]}</b>`,
    "",
    `✅ Completed orders: <b>${r.doneCount}</b>`,
    `💰 Revenue: <b>${money(r.revenueCents)}</b>`,
    `🧮 Average order: ${r.doneCount ? money(Math.round(r.revenueCents / r.doneCount)) : "—"}`,
    `⏳ Still open: ${r.openCount} (${money(r.openCents)})`,
    `❌ Rejected: ${r.rejectedCount}   🚫 Cancelled: ${r.cancelledCount}`,
  ];
  if (r.top.length > 0) {
    lines.push("", "<b>Top products</b>");
    r.top.forEach((p, i) => lines.push(`${i + 1}. ${esc(p.name)} — ${p.qty} sold, ${money(p.cents)}`));
  }
  if (r.daily.length > 0) {
    const max = Math.max(...r.daily.map((d) => d.cents));
    lines.push("", "<b>Revenue per day</b>");
    for (const d of r.daily) lines.push(`<code>${dayLabel(d.day).padEnd(11)}</code> ${bar(d.cents, max)} ${money(d.cents)}`);
  }
  lines.push("", "<i>Revenue counts completed orders, by the day they were placed.</i>");
  return lines.join("\n");
}

export function allShopsReportText(period: Period, rows: ShopTotal[]): string {
  if (rows.length === 0) return "No shops yet.";
  const total = rows.reduce((n, r) => n + r.cents, 0);
  const count = rows.reduce((n, r) => n + r.done_count, 0);
  return [
    `📊 <b>All shops — ${PERIOD_LABEL[period]}</b>`,
    "",
    ...rows.map((r) => `#${r.shop_id} ${esc(r.shop_name)}: ${r.done_count} orders, ${money(r.cents)}`),
    "",
    `<b>Total: ${count} orders, ${money(total)}</b>`,
  ].join("\n");
}

function csvCell(value: string | number): string {
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** One row per order item. Starts with a BOM so Excel opens it as UTF-8. */
export function ordersCsv(repo: Repo, shopId: number, period: Period, now = new Date()): string {
  const header = ["order_id", "placed_at", "status", "customer", "phone", "product", "qty", "unit_price_etb", "line_total_etb", "order_total_etb"];
  const rows = repo.reportCsvRows(shopId, periodRange(period, now)).map((r) =>
    [
      r.order_id,
      addisTime(r.created_at, true),
      r.status,
      r.customer_name,
      r.phone,
      r.product,
      r.qty,
      (r.unit_price_cents / 100).toFixed(2),
      ((r.unit_price_cents * r.qty) / 100).toFixed(2),
      (r.total_cents / 100).toFixed(2),
    ]
      .map(csvCell)
      .join(","),
  );
  return "﻿" + [header.join(","), ...rows].join("\r\n") + "\r\n";
}
