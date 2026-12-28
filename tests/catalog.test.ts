import { describe, expect, it } from "vitest";
import { categoriesOf, inCategory, matchCategory, MAX_RESULTS, searchProducts } from "../src/catalog.js";
import { UserError } from "../src/errors.js";
import { translator } from "../src/i18n/index.js";
import { categoriesKb, productsKb } from "../src/keyboards.js";
import { parseCategory, parseSearch } from "../src/validate.js";

function product(id: number, name: string, category: string | null) {
  return {
    id,
    shop_id: 1,
    name,
    price_cents: 1000,
    is_available: 1 as const,
    stock: null,
    photo_file_id: null,
    category,
    created_at: "",
  };
}

const PRODUCTS = [
  product(1, "Coffee", "Drinks"),
  product(2, "Tea", "Drinks"),
  product(3, "Bread", "Bakery"),
  product(4, "Soap", null),
  product(5, "ቡና", "መጠጦች"),
];

describe("categories", () => {
  it("lists the categories with counts, sorted, without products that have none", () => {
    expect(categoriesOf(PRODUCTS)).toEqual([
      { name: "Bakery", count: 1 },
      { name: "Drinks", count: 2 },
      { name: "መጠጦች", count: 1 },
    ]);
    expect(categoriesOf([product(1, "Soap", null)])).toEqual([]);
  });

  it("filters by category, and null gives the products without one", () => {
    expect(inCategory(PRODUCTS, "Drinks").map((p) => p.name)).toEqual(["Coffee", "Tea"]);
    expect(inCategory(PRODUCTS, null).map((p) => p.name)).toEqual(["Soap"]);
  });

  it("reuses the spelling already in the shop", () => {
    expect(matchCategory(["Drinks", "Bakery"], "drinks")).toBe("Drinks");
    expect(matchCategory(["Drinks"], "Snacks")).toBe("Snacks");
  });

  it("parses a category, or '-' to remove it", () => {
    expect(parseCategory("  Soft   drinks ")).toBe("Soft drinks");
    expect(parseCategory("-")).toBeNull();
    expect(parseCategory("none")).toBeNull();
    for (const bad of ["", "   ", "x".repeat(33)]) expect(() => parseCategory(bad)).toThrow(UserError);
  });
});

describe("search", () => {
  it("finds by name or category, ignoring case", () => {
    expect(searchProducts(PRODUCTS, "coffee").map((p) => p.id)).toEqual([1]);
    expect(searchProducts(PRODUCTS, "DRINKS").map((p) => p.id)).toEqual([1, 2]);
    expect(searchProducts(PRODUCTS, "ea").map((p) => p.id)).toEqual([2, 3]); // tEA, brEAd
  });

  it("needs every word to match", () => {
    expect(searchProducts(PRODUCTS, "tea drinks").map((p) => p.id)).toEqual([2]);
    expect(searchProducts(PRODUCTS, "tea bakery")).toEqual([]);
  });

  it("works for Amharic", () => {
    expect(searchProducts(PRODUCTS, "ቡና").map((p) => p.id)).toEqual([5]);
    expect(searchProducts(PRODUCTS, "መጠጦች").map((p) => p.id)).toEqual([5]);
  });

  it("returns nothing for an empty query and caps the results", () => {
    expect(searchProducts(PRODUCTS, "   ")).toEqual([]);
    const many = Array.from({ length: 30 }, (_, i) => product(i + 1, `Pen ${i}`, null));
    expect(searchProducts(many, "pen")).toHaveLength(MAX_RESULTS);
  });

  it("checks the search text", () => {
    expect(parseSearch("  sugar  free ")).toBe("sugar free");
    for (const bad of ["", "  ", "x".repeat(41)]) expect(() => parseSearch(bad)).toThrow(UserError);
  });
});

describe("keyboards", () => {
  const t = translator("en");
  const data = (kb: { inline_keyboard: { callback_data?: string }[][] }) =>
    kb.inline_keyboard.map((row) => row.map((b) => b.callback_data));

  it("shows category buttons by index, then other, all products and search", () => {
    const kb = categoriesKb(t, categoriesOf(PRODUCTS), 1, 0);
    expect(data(kb)).toEqual([
      ["cat:0", "cat:1"],
      ["cat:2"],
      ["cat:other"],
      ["cat:all", "search"],
      ["cart", "menu"],
    ]);
    expect(kb.inline_keyboard[0][1].text).toBe("🏷 Drinks (2)");
  });

  it("adds search and back buttons under a product list", () => {
    const kb = productsKb(t, [PRODUCTS[0]], 0, { search: "again", back: "categories" });
    expect(data(kb)).toEqual([["add:1"], ["search", "products"], ["cart", "menu"]]);
    expect(kb.inline_keyboard[1].map((b) => b.text)).toEqual(["🔍 Search again", "⬅️ Categories"]);
    expect(data(productsKb(t, [PRODUCTS[0]], 0))).toEqual([["add:1"], ["cart", "menu"]]);
  });

  it("keeps every callback under Telegram's 64-byte limit", () => {
    for (const row of data(categoriesKb(t, categoriesOf(PRODUCTS), 1, 99))) {
      for (const d of row) expect(Buffer.byteLength(d ?? "")).toBeLessThanOrEqual(64);
    }
  });
});
