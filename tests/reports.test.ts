import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/db.js";
import { createRepo, type Repo } from "../src/db/repo.js";
import { addisIso, addisTime } from "../src/format.js";
import { translator } from "../src/i18n/index.js";
import { buildShopReport, ordersCsv, periodRange, shopReportText } from "../src/reports.js";

const OWNER = 2002;
// 4 Dec 2026, 01:30 in Addis Ababa = 3 Dec 22:30 UTC.
const NOW = new Date("2026-12-03T22:30:00Z");
let db: DB;
let repo: Repo;

beforeEach(() => {
  db = openDb(":memory:");
  repo = createRepo(db);
});

function placeAt(shopId: number, productId: number, qty: number, createdAtUtc: string, status: string) {
  repo.changeQty(500, repo.getProduct(productId)!, qty);
  const o = repo.placeOrder({ shopId, customerId: 500, customerName: 'Hana "H"', phone: "0911223344", addressText: "Kazanchis" });
  db.prepare("UPDATE orders SET created_at = ?, status = ? WHERE id = ?").run(createdAtUtc, status, o.id);
  return o;
}

describe("periods (Addis Ababa time)", () => {
  it("uses local days, not UTC days", () => {
    expect(periodRange("today", NOW)).toMatchObject({ fromUtc: "2026-12-03 21:00:00", toUtc: "2026-12-04 21:00:00" });
    const week = periodRange("7d", NOW);
    expect(week.fromUtc).toBe("2026-11-27 21:00:00");
    expect(week.days).toHaveLength(7);
    expect(week.days[6]).toBe("2026-12-04");
  });

  it("handles months and the year boundary", () => {
    expect(periodRange("month", NOW)).toMatchObject({ fromUtc: "2026-11-30 21:00:00", toUtc: "2026-12-31 21:00:00" });
    const jan = new Date("2027-01-10T12:00:00Z");
    expect(periodRange("lastmonth", jan)).toMatchObject({ fromUtc: "2026-11-30 21:00:00", toUtc: "2026-12-31 21:00:00" });
  });

  it("formats times in Addis Ababa", () => {
    expect(addisTime("2026-12-03 22:30:00")).toBe("4 Dec, 01:30");
    expect(addisIso("2026-12-03 22:30:00")).toBe("2026-12-04 01:30");
  });
});

describe("shop report", () => {
  it("counts revenue from completed orders only, within the period", () => {
    const shop = repo.createShop("Shop", OWNER);
    const coffee = repo.addProduct(shop.id, "Coffee", 5000);
    const tea = repo.addProduct(shop.id, "Tea", 1000);

    placeAt(shop.id, coffee.id, 2, "2026-12-03 21:30:00", "done"); // today local: 100 ETB
    placeAt(shop.id, tea.id, 3, "2026-12-03 23:00:00", "done"); // today local: 30 ETB
    placeAt(shop.id, coffee.id, 1, "2026-12-03 23:10:00", "pending"); // open
    placeAt(shop.id, tea.id, 1, "2026-12-03 23:20:00", "rejected");
    placeAt(shop.id, coffee.id, 5, "2026-12-03 20:59:59", "done"); // yesterday local: not today

    const today = buildShopReport(repo, shop.id, "today", NOW);
    expect(today).toMatchObject({
      doneCount: 2, revenueCents: 13000, openCount: 1, openCents: 5000, rejectedCount: 1, cancelledCount: 0,
    });
    expect(today.top.map((p) => p.name)).toEqual(["Coffee", "Tea"]);

    const week = buildShopReport(repo, shop.id, "7d", NOW);
    expect(week.revenueCents).toBe(13000 + 25000);
    expect(week.daily.find((d) => d.day === "2026-12-03")!.cents).toBe(25000);
    expect(week.daily.find((d) => d.day === "2026-12-04")!.cents).toBe(13000);

    const text = shopReportText(translator("en"), shop, "7d", week);
    expect(text).toContain("380.00 ETB");
  });

  it("exports CSV with escaped values", () => {
    const shop = repo.createShop("Shop", OWNER);
    const coffee = repo.addProduct(shop.id, "Coffee, large", 5000);
    placeAt(shop.id, coffee.id, 2, "2026-12-03 21:30:00", "done");

    const csv = ordersCsv(repo, shop.id, "today", NOW);
    const lines = csv.replace("\uFEFF", "").trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('1,2026-12-04 00:30,done,"Hana ""H""",0911223344,"Coffee, large",2,50.00,100.00,100.00');
  });

  it("totals all shops for the operator", () => {
    const a = repo.createShop("A", OWNER);
    const b = repo.createShop("B", OWNER);
    placeAt(a.id, repo.addProduct(a.id, "X", 1000).id, 1, "2026-12-03 22:00:00", "done");
    const rows = repo.reportAllShops(periodRange("today", NOW));
    expect(rows).toEqual([
      { shop_id: a.id, shop_name: "A", done_count: 1, cents: 1000 },
      { shop_id: b.id, shop_name: "B", done_count: 0, cents: 0 },
    ]);
  });
});
