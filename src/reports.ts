// Sales reports: periods in Addis Ababa time (UTC+3, no daylight saving), text and CSV output.
import type { Repo, Shop } from "./db/repo.js";
import type { DayTotal, Range, ShopTotal, StatusTotal, TopProduct } from "./db/reports.js";
import { addisIso, esc, money } from "./format.js";
import { type Key, type Lang, LOCALE, type T } from "./i18n/index.js";

export const PERIODS = ["today", "7d", "month", "lastmonth"] as const;
export type Period = (typeof PERIODS)[number];

export function periodLabel(t: T, p: Period): string {
  return t(`period_${p}` as Key);
}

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
  creditSoldCents: number;
  creditCollectedCents: number;
}

export function summarize(
  statuses: StatusTotal[],
): Omit<ShopReport, "top" | "daily" | "creditSoldCents" | "creditCollectedCents"> {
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
  const credit = repo.reportCredit(shopId, range);
  return {
    creditSoldCents: credit.soldCents,
    creditCollectedCents: credit.collectedCents,
    ...summarize(repo.reportByStatus(shopId, range)),
    top: repo.reportTopProducts(shopId, range),
    daily: period === "7d" ? range.days.map((day) => ({ day, cents: byDay.get(day) ?? 0 })) : [],
  };
}

function bar(value: number, max: number, width = 10): string {
  if (max <= 0 || value <= 0) return "▁";
  return "▇".repeat(Math.max(1, Math.round((value / max) * width)));
}

function dayLabel(day: string, lang: Lang): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(LOCALE[lang], {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export function shopReportText(t: T, shop: Shop, period: Period, r: ShopReport): string {
  const m = (cents: number) => money(cents, t.lang);
  const lines = [
    t("report_title", { shop: esc(shop.name), period: periodLabel(t, period) }),
    "",
    t("report_done", { n: r.doneCount }),
    t("report_revenue", { total: m(r.revenueCents) }),
    t("report_avg", { avg: r.doneCount ? m(Math.round(r.revenueCents / r.doneCount)) : "—" }),
    t("report_open", { n: r.openCount, total: m(r.openCents) }),
    t("report_rejected_cancelled", { rejected: r.rejectedCount, cancelled: r.cancelledCount }),
  ];
  if (r.creditSoldCents > 0 || r.creditCollectedCents > 0) {
    lines.push(t("report_credit_sold", { total: m(r.creditSoldCents) }));
    lines.push(t("report_credit_collected", { total: m(r.creditCollectedCents) }));
  }
  if (r.top.length > 0) {
    lines.push("", t("report_top"));
    r.top.forEach((p, i) => lines.push(t("report_top_line", { i: i + 1, name: esc(p.name), qty: p.qty, total: m(p.cents) })));
  }
  if (r.daily.length > 0) {
    const max = Math.max(...r.daily.map((d) => d.cents));
    lines.push("", t("report_daily"));
    for (const d of r.daily) {
      lines.push(`<code>${dayLabel(d.day, t.lang).padEnd(11)}</code> ${bar(d.cents, max)} ${m(d.cents)}`);
    }
  }
  lines.push("", t("report_footnote"));
  return lines.join("\n");
}

export function allShopsReportText(t: T, period: Period, rows: ShopTotal[]): string {
  if (rows.length === 0) return t("op_no_shops");
  const total = rows.reduce((n, r) => n + r.cents, 0);
  const count = rows.reduce((n, r) => n + r.done_count, 0);
  return [
    t("all_shops_title", { period: periodLabel(t, period) }),
    "",
    ...rows.map((r) =>
      t("all_shops_line", { id: r.shop_id, name: esc(r.shop_name), n: r.done_count, total: money(r.cents, t.lang) }),
    ),
    "",
    t("all_shops_total", { n: count, total: money(total, t.lang) }),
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
      addisIso(r.created_at),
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
