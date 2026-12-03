import { describe, expect, it } from "vitest";
import { am } from "../src/i18n/am.js";
import { en } from "../src/i18n/en.js";
import { guessLang, LANGS, tr, translator } from "../src/i18n/index.js";
import type { Key } from "../src/i18n/types.js";
import { UserError } from "../src/errors.js";
import { addisTime, money, statusLabel } from "../src/format.js";
import { isCancelText } from "../src/keyboards.js";

const keys = Object.keys(en) as Key[];
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("translations", () => {
  it("Amharic has every key, and nothing extra", () => {
    expect(Object.keys(am).sort()).toEqual([...keys].sort());
  });

  it("every Amharic text uses the same placeholders as English", () => {
    for (const k of keys) expect(placeholders(am[k]), k).toEqual(placeholders(en[k]));
  });

  it("every Amharic text is translated (differs from English) except a few shared ones", () => {
    const shared = new Set<Key>(["lang_choose", "btn_csv", "card_customer", "card_phone", "report_title", "op_report_usage"]);
    for (const k of keys) if (!shared.has(k)) expect(am[k], k).not.toBe(en[k]);
  });

  it("HTML tags are balanced in every text", () => {
    for (const lang of LANGS) {
      for (const k of keys) {
        const s = tr(lang, k);
        for (const tag of ["b", "i", "s", "code"]) {
          const open = s.split(`<${tag}>`).length - 1;
          const close = s.split(`</${tag}>`).length - 1;
          expect(open, `${lang}.${k} <${tag}>`).toBe(close);
        }
      }
    }
  });

  it("fills placeholders and leaves unknown ones visible", () => {
    expect(tr("en", "added", { name: "Tea", qty: 2 })).toBe("Added Tea (2 in cart)");
    expect(tr("am", "added", { name: "ሻይ", qty: 2 })).toBe("ሻይ ተጨምሯል (በጋሪው 2)");
    expect(tr("en", "added", { name: "Tea" })).toBe("Added Tea ({qty} in cart)");
  });

  it("guesses Amharic from the Telegram app language", () => {
    expect(guessLang("am")).toBe("am");
    expect(guessLang("en-US")).toBe("en");
    expect(guessLang(undefined)).toBe("en");
  });

  it("formats money, dates and statuses per language", () => {
    expect(money(150050, "en")).toBe("1,500.50 ETB");
    expect(money(150050, "am")).toBe("1,500.50 ብር");
    expect(addisTime("2026-12-03 22:30:00", "am")).toMatch(/^ዲሴም 4፣ 01:30$/);
    expect(statusLabel(translator("am"), "on_the_way")).toBe("🚚 በመንገድ ላይ");
  });

  it("recognises the cancel button in any language", () => {
    expect(isCancelText("❌ Cancel")).toBe(true);
    expect(isCancelText("❌ ሰርዝ")).toBe(true);
    expect(isCancelText("Cancel")).toBe(false);
  });

  it("user errors carry a key and an English message", () => {
    const e = new UserError("err_only_left", { stock: 2, name: "Honey" });
    expect(e.message).toBe("Only 2 of Honey left.");
    expect(translator("am")(e.key, e.params)).toBe("የቀረው Honey 2 ብቻ ነው።");
  });
});

describe("saved language", () => {
  it("stores each user's choice and defaults to English for messages to others", async () => {
    const { openDb } = await import("../src/db/db.js");
    const { createRepo } = await import("../src/db/repo.js");
    const repo = createRepo(openDb(":memory:"));
    expect(repo.getUserLang(7)).toBeUndefined();
    expect(repo.langOf(7)).toBe("en");
    repo.setUserLang(7, "am");
    expect(repo.langOf(7)).toBe("am");
    repo.setUserLang(7, "en");
    expect(repo.getUserLang(7)).toBe("en");
  });
});
