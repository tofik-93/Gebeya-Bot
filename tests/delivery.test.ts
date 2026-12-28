import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { checkoutTotals, createRepo, type Repo } from "../src/db/repo.js";
import { UserError } from "../src/errors.js";
import { cartText, orderCardText } from "../src/format.js";
import { translator } from "../src/i18n/index.js";
import { parseAmount } from "../src/validate.js";

const CUSTOMER = 1001;
const OWNER = 2002;
let repo: Repo;

beforeEach(() => {
  repo = createRepo(openDb(":memory:"));
});

function setup(feeCents = 5000, minCents = 0) {
  const shop = repo.createShop("Test Shop", OWNER);
  repo.setDeliveryFee(shop.id, feeCents);
  repo.setMinOrder(shop.id, minCents);
  const coffee = repo.addProduct(shop.id, "Coffee", 6000);
  return { shop: repo.getShop(shop.id)!, coffee };
}

function order(shopId: number, paymentMethod: "cash" | "credit" = "cash") {
  return repo.placeOrder({
    shopId,
    customerId: CUSTOMER,
    customerName: "Almaz",
    phone: "0911223344",
    addressText: "Bole, near the bank",
    paymentMethod,
  });
}

describe("delivery fee and minimum order", () => {
  it("new shops have free delivery and no minimum", () => {
    const shop = repo.createShop("New", OWNER);
    expect(shop).toMatchObject({ delivery_fee_cents: 0, min_order_cents: 0 });
  });

  it("adds the delivery fee to the order total and keeps it on the order", () => {
    const { shop, coffee } = setup(5000);
    repo.changeQty(CUSTOMER, coffee, 2);
    expect(checkoutTotals(shop, repo.getCart(CUSTOMER, shop.id))).toEqual({
      subtotal: 12000,
      fee: 5000,
      total: 17000,
      short: 0,
    });
    const o = order(shop.id);
    expect(o).toMatchObject({ total_cents: 17000, delivery_fee_cents: 5000 });

    // Changing the fee later does not change orders already placed.
    repo.setDeliveryFee(shop.id, 9000);
    expect(repo.getOrder(o.id)!.total_cents).toBe(17000);
  });

  it("charges no fee on an empty cart", () => {
    const { shop } = setup(5000);
    expect(checkoutTotals(shop, [])).toMatchObject({ fee: 0, total: 0 });
  });

  it("refuses orders below the minimum and accepts them once it is reached", () => {
    const { shop, coffee } = setup(0, 10000);
    repo.changeQty(CUSTOMER, coffee, 1); // 60 birr, minimum 100
    expect(checkoutTotals(shop, repo.getCart(CUSTOMER, shop.id)).short).toBe(4000);
    expect(() => order(shop.id)).toThrow(UserError);
    expect(repo.getCart(CUSTOMER, shop.id)).toHaveLength(1); // cart is kept

    repo.changeQty(CUSTOMER, coffee, 1); // 120 birr
    expect(order(shop.id).total_cents).toBe(12000);
  });

  it("the minimum counts the items only, not the delivery fee", () => {
    const { shop, coffee } = setup(5000, 10000);
    repo.changeQty(CUSTOMER, coffee, 1); // 60 + 50 fee = 110, but items are only 60
    expect(() => order(shop.id)).toThrow(UserError);
  });

  it("credit must cover the delivery fee too", () => {
    const { shop, coffee } = setup(5000);
    repo.setCreditLimit(shop.id, { customer_tg_id: CUSTOMER, customer_name: "Almaz", phone: "0911223344" }, 10000);
    repo.changeQty(CUSTOMER, coffee, 1); // 60 + 50 = 110 > 100 limit
    expect(() => order(shop.id, "credit")).toThrow(UserError);
  });

  it("shows items, delivery and total in the cart and on the order card", () => {
    const { shop, coffee } = setup(5000, 20000);
    const t = translator("en");
    repo.changeQty(CUSTOMER, coffee, 2);
    const cart = cartText(t, shop, repo.getCart(CUSTOMER, shop.id));
    expect(cart).toContain("Items: 120.00 ETB");
    expect(cart).toContain("Delivery: 50.00 ETB");
    expect(cart).toContain("Total: 170.00 ETB");
    expect(cart).toContain("Add 80.00 ETB more");

    repo.setMinOrder(shop.id, 0);
    const o = order(shop.id);
    const card = orderCardText(t, repo.getShop(shop.id)!, o, repo.getOrderItems(o.id));
    expect(card).toContain("Delivery: 50.00 ETB");
    expect(card).toContain("Total: 170.00 ETB");
  });

  it("shows only the total when delivery is free", () => {
    const { shop, coffee } = setup(0);
    repo.changeQty(CUSTOMER, coffee, 1);
    const cart = cartText(translator("en"), shop, repo.getCart(CUSTOMER, shop.id));
    expect(cart).not.toContain("Delivery");
    expect(cart).toContain("Total: 60.00 ETB");
  });

  it("parses amounts that may be zero", () => {
    expect(parseAmount("0")).toBe(0);
    expect(parseAmount("50")).toBe(5000);
    expect(parseAmount("12.5 birr")).toBe(1250);
    for (const bad of ["-5", "abc", ""]) expect(() => parseAmount(bad)).toThrow(UserError);
  });
});

describe("product photos", () => {
  it("sets and removes a photo", () => {
    const { coffee } = setup();
    expect(coffee.photo_file_id).toBeNull();
    repo.setProductPhoto(coffee.id, "AgACAgQAAxkBAAI");
    expect(repo.getProduct(coffee.id)!.photo_file_id).toBe("AgACAgQAAxkBAAI");
    repo.setProductPhoto(coffee.id, null);
    expect(repo.getProduct(coffee.id)!.photo_file_id).toBeNull();
  });
});

describe("product categories", () => {
  it("sets and removes a category", () => {
    const { coffee } = setup();
    expect(coffee.category).toBeNull();
    repo.setProductCategory(coffee.id, "Drinks");
    expect(repo.getProduct(coffee.id)!.category).toBe("Drinks");
    repo.setProductCategory(coffee.id, null);
    expect(repo.getProduct(coffee.id)!.category).toBeNull();
  });

  it("the database refuses an empty or too long category", () => {
    const { coffee } = setup();
    expect(() => repo.setProductCategory(coffee.id, "")).toThrow();
    expect(() => repo.setProductCategory(coffee.id, "x".repeat(33))).toThrow();
  });
});
