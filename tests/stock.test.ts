import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { createRepo, type Repo } from "../src/db/repo.js";
import { UserError } from "../src/errors.js";
import { parseStock } from "../src/validate.js";

const OWNER = 2002;
const ALICE = 1001;
const BOB = 1002;
let repo: Repo;

beforeEach(() => {
  repo = createRepo(openDb(":memory:"));
});

function setup(stock: number | null) {
  const shop = repo.createShop("Shop", OWNER);
  const p = repo.addProduct(shop.id, "Honey", 30000);
  repo.setProductStock(p.id, stock);
  return { shop, product: () => repo.getProduct(p.id)! };
}

const orderFor = (shopId: number, customerId: number) =>
  repo.placeOrder({ shopId, customerId, customerName: "C", phone: "0911223344", addressText: "Megenagna" });

describe("stock counts", () => {
  it("new products are not counted, so v1 behaviour is unchanged", () => {
    const { shop, product } = setup(null);
    expect(product().stock).toBeNull();
    repo.changeQty(ALICE, product(), 50);
    orderFor(shop.id, ALICE);
    expect(product().stock).toBeNull();
  });

  it("takes stock when an order is placed and hides a sold-out product", () => {
    const { shop, product } = setup(2);
    repo.changeQty(ALICE, product(), 2);
    const order = orderFor(shop.id, ALICE);
    expect(product().stock).toBe(0);
    expect(repo.listProducts(shop.id, true)).toHaveLength(0);
    expect(repo.listProducts(shop.id)).toHaveLength(1); // the owner still sees it
    expect(repo.lowStockInOrder(order.id).map((p) => p.stock)).toEqual([0]);
  });

  it("does not let the cart go above stock", () => {
    const { product } = setup(2);
    repo.changeQty(ALICE, product(), 2);
    expect(() => repo.changeQty(ALICE, product(), 1)).toThrow(/Only 2 of Honey left/);
  });

  it("refuses the second order for the last item and rolls it back", () => {
    const { shop, product } = setup(1);
    repo.changeQty(ALICE, product(), 1);
    repo.changeQty(BOB, product(), 1);
    orderFor(shop.id, ALICE);

    expect(() => orderFor(shop.id, BOB)).toThrow(UserError);
    expect(product().stock).toBe(0);
    expect(repo.getCart(BOB, shop.id)).toHaveLength(1); // Bob's cart is kept
    expect(repo.listCustomerOrders(BOB)).toHaveLength(0);
  });

  it("gives stock back when an order is rejected or cancelled, not when delivered", () => {
    const { shop, product } = setup(10);
    repo.changeQty(ALICE, product(), 3);
    const rejected = orderFor(shop.id, ALICE);
    expect(product().stock).toBe(7);
    repo.transitionOrder(rejected.id, "rejected", OWNER);
    expect(product().stock).toBe(10);

    repo.changeQty(ALICE, product(), 4);
    const cancelled = orderFor(shop.id, ALICE);
    repo.transitionOrder(cancelled.id, "cancelled", ALICE);
    expect(product().stock).toBe(10);

    repo.changeQty(ALICE, product(), 5);
    const delivered = orderFor(shop.id, ALICE);
    repo.transitionOrder(delivered.id, "accepted", OWNER);
    repo.transitionOrder(delivered.id, "done", OWNER);
    expect(product().stock).toBe(5);
  });

  it("does not give back stock that was never taken", () => {
    const { shop, product } = setup(null);
    repo.changeQty(ALICE, product(), 3);
    const order = orderFor(shop.id, ALICE);
    repo.setProductStock(product().id, 5); // owner starts counting after the order
    repo.transitionOrder(order.id, "rejected", OWNER);
    expect(product().stock).toBe(5);
  });

  it("warns about low stock only at or below 3", () => {
    const { shop, product } = setup(10);
    repo.changeQty(ALICE, product(), 6);
    expect(repo.lowStockInOrder(orderFor(shop.id, ALICE).id)).toHaveLength(0); // 4 left
    repo.changeQty(ALICE, product(), 1);
    expect(repo.lowStockInOrder(orderFor(shop.id, ALICE).id)).toHaveLength(1); // 3 left
  });

  it("parses stock input", () => {
    expect(parseStock("20")).toBe(20);
    expect(parseStock(" 0 ")).toBe(0);
    expect(parseStock("-")).toBeNull();
    expect(parseStock("off")).toBeNull();
    for (const bad of ["-5", "2.5", "abc", "", "100001"]) expect(() => parseStock(bad)).toThrow(UserError);
  });

  it("rejects negative stock at the database level", () => {
    const { product } = setup(1);
    expect(() => repo.setProductStock(product().id, -1)).toThrow();
  });
});
