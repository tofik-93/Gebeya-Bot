import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { createRepo } from "../src/db/repo.js";
import { UserError } from "../src/errors.js";
import {
  closedDaysText,
  dayName,
  hoursText,
  isOpenAt,
  nextOpening,
  parseHours,
  toggleDay,
  whenText,
  type Hours,
} from "../src/hours.js";
import { translator } from "../src/i18n/index.js";
import { hoursKb, shopListKb } from "../src/keyboards.js";

/** A moment given in Addis Ababa local time. 28 Dec 2026 is a Monday. */
const at = (local: string) => Date.parse(`${local}+03:00`);
const hours = (open: string | null, close: string | null, closed_days = ""): Hours => {
  const min = (s: string | null) => (s === null ? null : Number(s.slice(0, 2)) * 60 + Number(s.slice(3)));
  return { open_min: min(open), close_min: min(close), closed_days };
};
const en = translator("en");

describe("opening hours", () => {
  it("a shop with no hours is always open", () => {
    expect(isOpenAt(hours(null, null), at("2026-12-28T03:00"))).toBe(true);
    expect(nextOpening(hours(null, null), at("2026-12-28T03:00"))).toBeUndefined();
  });

  it("is open between opening and closing time, in Addis Ababa time", () => {
    const h = hours("08:00", "20:00");
    expect(isOpenAt(h, at("2026-12-28T07:59"))).toBe(false);
    expect(isOpenAt(h, at("2026-12-28T08:00"))).toBe(true);
    expect(isOpenAt(h, at("2026-12-28T19:59"))).toBe(true);
    expect(isOpenAt(h, at("2026-12-28T20:00"))).toBe(false);
  });

  it("handles hours past midnight, counting after midnight as the day before", () => {
    const h = hours("18:00", "02:00", "0"); // closed on Sunday
    expect(isOpenAt(h, at("2026-12-28T23:00"))).toBe(true); // Monday evening
    expect(isOpenAt(h, at("2026-12-29T01:30"))).toBe(true); // still Monday's night
    expect(isOpenAt(h, at("2026-12-29T02:00"))).toBe(false);
    expect(isOpenAt(h, at("2026-12-28T01:00"))).toBe(false); // Sunday's night: closed
    expect(isOpenAt(h, at("2026-12-27T19:00"))).toBe(false); // Sunday evening: closed
  });

  it("closed days close the whole day, also without hours", () => {
    expect(isOpenAt(hours(null, null, "1"), at("2026-12-28T12:00"))).toBe(false); // Monday
    expect(isOpenAt(hours(null, null, "1"), at("2026-12-29T00:00"))).toBe(true); // Tuesday
  });

  it("finds the next opening", () => {
    const h = hours("08:00", "20:00", "0");
    expect(nextOpening(h, at("2026-12-28T06:00"))).toBe(at("2026-12-28T08:00")); // later today
    expect(nextOpening(h, at("2026-12-28T21:00"))).toBe(at("2026-12-29T08:00")); // tomorrow
    expect(nextOpening(h, at("2026-12-26T21:00"))).toBe(at("2026-12-28T08:00")); // Saturday night → Monday
    expect(nextOpening(h, at("2026-12-28T12:00"))).toBeUndefined(); // open now
    expect(nextOpening(hours("08:00", "20:00", "0123456"), at("2026-12-28T12:00"))).toBeUndefined(); // never
  });

  it("says when it opens", () => {
    const now = at("2026-12-26T21:00"); // Saturday
    expect(whenText(en, at("2026-12-26T22:00"), now)).toBe("today at 22:00");
    expect(whenText(en, at("2026-12-27T08:00"), now)).toBe("tomorrow at 08:00");
    expect(whenText(en, at("2026-12-28T08:30"), now)).toBe("on Monday at 08:30");
    expect(whenText(translator("am"), at("2026-12-28T08:30"), now)).toBe(`${dayName("am", 1)} 08:30 ላይ`);
  });

  it("describes the hours and closed days", () => {
    expect(hoursText(en, hours("08:00", "20:30"))).toBe("08:00–20:30");
    expect(hoursText(en, hours(null, null))).toBe("all day");
    expect(closedDaysText(en, hours(null, null, "06"))).toBe("Saturday, Sunday"); // Monday first
    expect(closedDaysText(en, hours(null, null))).toBe("none");
  });

  it("parses the hours owners type", () => {
    expect(parseHours("8:00-20:00")).toEqual({ open: 480, close: 1200 });
    expect(parseHours("8-20")).toEqual({ open: 480, close: 1200 });
    expect(parseHours(" 08.30 – 21:15 ")).toEqual({ open: 510, close: 1275 });
    expect(parseHours("18:00 to 02:00")).toEqual({ open: 1080, close: 120 });
    expect(parseHours("9-24")).toEqual({ open: 540, close: 0 });
    expect(parseHours("-")).toBeNull();
    for (const bad of ["", "8", "8:00-8:00", "25-26", "8:60-20", "abc", "8:00-20:00-21:00"]) {
      expect(() => parseHours(bad), bad).toThrow(UserError);
    }
  });

  it("toggles a closed day", () => {
    expect(toggleDay("", 0)).toBe("0");
    expect(toggleDay("06", 3)).toBe("036");
    expect(toggleDay("036", 3)).toBe("06");
  });
});

describe("opening hours in the bot", () => {
  it("stores the hours and refuses orders while closed", () => {
    const repo = createRepo(openDb(":memory:"));
    const shop = repo.createShop("Night Shop", 2002);
    expect(shop).toMatchObject({ open_min: null, close_min: null, closed_days: "" });
    const tea = repo.addProduct(shop.id, "Tea", 1000);
    repo.setShopHours(shop.id, { open: 480, close: 1200 });
    repo.setClosedDays(shop.id, "0");
    expect(repo.getShop(shop.id)).toMatchObject({ open_min: 480, close_min: 1200, closed_days: "0" });

    repo.changeQty(1001, tea, 1);
    const order = (now: number) =>
      repo.placeOrder({ shopId: shop.id, customerId: 1001, customerName: "A", phone: "0911223344", addressText: "Bole road", now });
    expect(() => order(at("2026-12-28T21:00"))).toThrow(UserError);
    expect(() => order(at("2026-12-27T12:00"))).toThrow(UserError); // Sunday
    expect(repo.getCart(1001, shop.id)).toHaveLength(1); // cart kept
    expect(order(at("2026-12-28T12:00")).status).toBe("pending");

    repo.setShopHours(shop.id, null);
    expect(repo.getShop(shop.id)).toMatchObject({ open_min: null, close_min: null });
  });

  it("the database refuses bad values", () => {
    const repo = createRepo(openDb(":memory:"));
    const shop = repo.createShop("S", 1);
    expect(() => repo.setClosedDays(shop.id, "7")).toThrow();
    expect(() => repo.setShopHours(shop.id, { open: 1440, close: 10 })).toThrow();
  });

  it("marks closed shops in the shop list, and shows the day buttons", () => {
    const repo = createRepo(openDb(":memory:"));
    const s = repo.createShop("Cafe", 1);
    repo.setShopHours(s.id, { open: 480, close: 1200 });
    const shop = repo.getShop(s.id)!;
    expect(shopListKb(en, [shop], at("2026-12-28T22:00")).inline_keyboard[0][0].text).toBe("🏪 Cafe · 🌙 closed now");
    expect(shopListKb(en, [shop], at("2026-12-28T10:00")).inline_keyboard[0][0].text).toBe("🏪 Cafe");

    repo.setClosedDays(s.id, "0");
    const kb = hoursKb(en, repo.getShop(s.id)!).inline_keyboard;
    expect(kb[0].map((b) => (b as { callback_data: string }).callback_data)).toEqual([`ohset:${s.id}`, `ohall:${s.id}`]);
    expect(kb[1].map((b) => b.text)).toEqual(["✅ Mon", "✅ Tue", "✅ Wed", "✅ Thu"]);
    expect(kb[2].map((b) => b.text)).toEqual(["✅ Fri", "✅ Sat", "⛔ Sun"]);
  });
});
