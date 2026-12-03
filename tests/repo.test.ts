import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { createRepo, type Repo } from "../src/db/repo.js";
import { UserError } from "../src/errors.js";

const CUSTOMER = 1001;
const OWNER = 2002;
let repo: Repo;

beforeEach(() => {
  repo = createRepo(openDb(":memory:"));
});

function setup() {
  const shop = repo.createShop("Test Shop", OWNER);
  const coffee = repo.addProduct(shop.id, "Coffee", 6000);
  const bread = repo.addProduct(shop.id, "Bread", 1550);
  return { shop, coffee, bread };
}

describe("shops and products", () => {
  it("creates a shop that is open, and switches it off", () => {
    const { shop } = setup();
    expect(shop.is_open).toBe(1);
    repo.setShopOpen(shop.id, false);
    expect(repo.getShop(shop.id)!.is_open).toBe(0);
    expect(repo.listOpenShops()).toHaveLength(0);
  });

  it("hides unavailable products from customers", () => {
    const { shop, bread } = setup();
    repo.setProductAvailable(bread.id, false);
    expect(repo.listProducts(shop.id, true).map((p) => p.name)).toEqual(["Coffee"]);
    expect(repo.listProducts(shop.id)).toHaveLength(2);
  });

  it("rejects a zero price at the database level", () => {
    const { shop } = setup();
    expect(() => repo.addProduct(shop.id, "Free", 0)).toThrow();
  });
});

describe("cart", () => {
  it("adds, changes and removes items", () => {
    const { shop, coffee, bread } = setup();
    expect(repo.changeQty(CUSTOMER, coffee, 1)).toBe(1);
    expect(repo.changeQty(CUSTOMER, coffee, 1)).toBe(2);
    repo.changeQty(CUSTOMER, bread, 1);
    expect(repo.cartCount(CUSTOMER, shop.id)).toBe(3);

    expect(repo.changeQty(CUSTOMER, coffee, -1)).toBe(1);
    expect(repo.changeQty(CUSTOMER, coffee, -1)).toBe(0); // quantity 0 removes the line
    expect(repo.getCart(CUSTOMER, shop.id).map((l) => l.name)).toEqual(["Bread"]);

    repo.removeFromCart(CUSTOMER, bread.id);
    expect(repo.getCart(CUSTOMER, shop.id)).toHaveLength(0);
  });

  it("caps the quantity at 99", () => {
    const { coffee } = setup();
    for (let i = 0; i < 99; i++) repo.changeQty(CUSTOMER, coffee, 1);
    expect(() => repo.changeQty(CUSTOMER, coffee, 1)).toThrow(UserError);
  });

  it("refuses to add an unavailable product", () => {
    const { bread } = setup();
    repo.setProductAvailable(bread.id, false);
    expect(() => repo.changeQty(CUSTOMER, repo.getProduct(bread.id)!, 1)).toThrow(UserError);
  });
});

describe("orders", () => {
  it("places an order from the cart, snapshots prices and empties the cart", () => {
    const { shop, coffee, bread } = setup();
    repo.changeQty(CUSTOMER, coffee, 2);
    repo.changeQty(CUSTOMER, bread, 1);
    const order = repo.placeOrder({
      shopId: shop.id,
      customerId: CUSTOMER,
      customerName: "Abebe",
      phone: "+251911223344",
      lat: 9.03,
      lng: 38.74,
    });
    expect(order.total_cents).toBe(2 * 6000 + 1550);
    expect(order.status).toBe("pending");
    expect(repo.getCart(CUSTOMER, shop.id)).toHaveLength(0);

    repo.setProductPrice(coffee.id, 9999);
    const items = repo.getOrderItems(order.id);
    expect(items.find((i) => i.name === "Coffee")!.unit_price_cents).toBe(6000);
  });

  it("refuses an empty cart, a missing location, or unavailable items", () => {
    const { shop, coffee } = setup();
    const base = { shopId: shop.id, customerId: CUSTOMER, customerName: "A", phone: "0911223344" };
    expect(() => repo.placeOrder({ ...base, addressText: "Bole" })).toThrow(UserError);

    repo.changeQty(CUSTOMER, coffee, 1);
    expect(() => repo.placeOrder(base)).toThrow(UserError);

    repo.setProductAvailable(coffee.id, false);
    expect(() => repo.placeOrder({ ...base, addressText: "Bole" })).toThrow(UserError);
    expect(repo.getCart(CUSTOMER, shop.id)).toHaveLength(1); // nothing changed
  });

  it("only allows valid status changes", () => {
    const { shop, coffee } = setup();
    repo.changeQty(CUSTOMER, coffee, 1);
    const order = repo.placeOrder({
      shopId: shop.id, customerId: CUSTOMER, customerName: "A", phone: "0911223344", addressText: "Bole, near Edna Mall",
    });
    expect(repo.transitionOrder(order.id, "done", OWNER)).toBeUndefined(); // must be accepted first
    expect(repo.transitionOrder(order.id, "accepted", OWNER)!.status).toBe("accepted");
    expect(repo.transitionOrder(order.id, "rejected", OWNER)).toBeUndefined(); // already accepted
    expect(repo.transitionOrder(order.id, "done", OWNER)!.status).toBe("done");
    expect(repo.listActiveOrders(shop.id)).toHaveLength(0);
  });
});
