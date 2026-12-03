import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/db.js";
import { createRepo, type Repo } from "../src/db/repo.js";
import { UserError } from "../src/errors.js";
import { buildShopReport, periodRange } from "../src/reports.js";

const OWNER = 2002;
const ALMAZ = 1001;
const OTHER = 1002;
let db: DB;
let repo: Repo;

beforeEach(() => {
  db = openDb(":memory:");
  repo = createRepo(db);
});

/** A shop with one product at 500 ETB and a first cash order from Almaz, so she is a known customer. */
function setup() {
  const shop = repo.createShop("Shop", OWNER);
  const product = repo.addProduct(shop.id, "Sugar", 50000);
  order(shop.id, product.id, 1, "cash");
  const almaz = repo.getShopCustomer(shop.id, ALMAZ)!;
  return { shop, product, almaz };
}

function order(shopId: number, productId: number, qty: number, paymentMethod: "cash" | "credit", customerId = ALMAZ) {
  repo.changeQty(customerId, repo.getProduct(productId)!, qty);
  return repo.placeOrder({
    shopId,
    customerId,
    customerName: "Almaz Tesfaye",
    phone: "0911223344",
    addressText: "Kazanchis",
    paymentMethod,
  });
}

describe("customer credit", () => {
  it("knows the shop's customers from their orders", () => {
    const { shop, almaz } = setup();
    expect(almaz).toMatchObject({ customer_tg_id: ALMAZ, customer_name: "Almaz Tesfaye", phone: "0911223344" });
    expect(repo.listShopCustomers(shop.id).map((c) => c.customer_tg_id)).toEqual([ALMAZ]);
    expect(repo.getShopCustomer(shop.id, OTHER)).toBeUndefined();
  });

  it("refuses credit orders without a credit account", () => {
    const { shop, product } = setup();
    expect(repo.creditAvailable(shop.id, ALMAZ)).toBeUndefined();
    expect(() => order(shop.id, product.id, 1, "credit")).toThrow(/cannot buy on credit/);
  });

  it("charges the account only when the shop accepts", () => {
    const { shop, product, almaz } = setup();
    repo.setCreditLimit(shop.id, almaz, 200000); // 2,000 ETB
    const o = order(shop.id, product.id, 2, "credit"); // 1,000 ETB
    expect(o).toMatchObject({ status: "pending", payment_method: "credit", payment_status: "unpaid" });
    expect(repo.creditBalance(shop.id, ALMAZ)).toBe(0);
    expect(repo.creditAvailable(shop.id, ALMAZ)).toBe(100000); // the pending order holds its amount

    repo.transitionOrder(o.id, "accepted", OWNER);
    expect(repo.creditBalance(shop.id, ALMAZ)).toBe(100000);
    expect(repo.creditAvailable(shop.id, ALMAZ)).toBe(100000);
    expect(repo.listCreditEntries(shop.id, ALMAZ)).toMatchObject([{ kind: "charge", amount_cents: 100000, order_id: o.id }]);

    // Delivering does not charge again.
    repo.transitionOrder(o.id, "done", OWNER);
    expect(repo.creditBalance(shop.id, ALMAZ)).toBe(100000);
  });

  it("charges nothing for a rejected or cancelled credit order", () => {
    const { shop, product, almaz } = setup();
    repo.setCreditLimit(shop.id, almaz, 200000);
    const a = order(shop.id, product.id, 1, "credit");
    repo.transitionOrder(a.id, "rejected", OWNER);
    const b = order(shop.id, product.id, 1, "credit");
    repo.transitionOrder(b.id, "cancelled", ALMAZ);
    expect(repo.creditBalance(shop.id, ALMAZ)).toBe(0);
    expect(repo.creditAvailable(shop.id, ALMAZ)).toBe(200000);
  });

  it("enforces the limit, counting orders still waiting for the shop", () => {
    const { shop, product, almaz } = setup();
    repo.setCreditLimit(shop.id, almaz, 120000); // 1,200 ETB
    order(shop.id, product.id, 2, "credit"); // 1,000 ETB pending
    expect(() => order(shop.id, product.id, 1, "credit")).toThrow(/You can still use 200.00 ETB/);
    expect(repo.getCart(ALMAZ, shop.id)).toHaveLength(1); // refused order keeps the cart
  });

  it("records repayments and refuses more than is owed", () => {
    const { shop, product, almaz } = setup();
    repo.setCreditLimit(shop.id, almaz, 200000);
    const o = order(shop.id, product.id, 3, "credit");
    repo.transitionOrder(o.id, "accepted", OWNER); // owes 1,500

    expect(repo.recordCreditPayment(shop.id, ALMAZ, 50000, OWNER, "cash at the shop")).toBe(100000);
    expect(() => repo.recordCreditPayment(shop.id, ALMAZ, 100001, OWNER)).toThrow(UserError);
    expect(repo.recordCreditPayment(shop.id, ALMAZ, 100000, OWNER)).toBe(0);
    expect(repo.listCreditEntries(shop.id, ALMAZ).map((e) => [e.kind, e.amount_cents])).toEqual([
      ["payment", -100000],
      ["payment", -50000],
      ["charge", 150000],
    ]);
    expect(() => repo.recordCreditPayment(shop.id, OTHER, 100, OWNER)).toThrow(/no credit account/);
  });

  it("pausing credit blocks new credit orders but keeps the balance", () => {
    const { shop, product, almaz } = setup();
    repo.setCreditLimit(shop.id, almaz, 200000);
    const o = order(shop.id, product.id, 1, "credit");
    repo.transitionOrder(o.id, "accepted", OWNER);
    repo.setCreditActive(shop.id, ALMAZ, false);
    expect(repo.creditAvailable(shop.id, ALMAZ)).toBeUndefined();
    expect(() => order(shop.id, product.id, 1, "credit")).toThrow(UserError);
    expect(repo.creditBalance(shop.id, ALMAZ)).toBe(50000);

    // Changing the limit turns it back on.
    repo.setCreditLimit(shop.id, almaz, 300000);
    expect(repo.creditAvailable(shop.id, ALMAZ)).toBe(250000);
  });

  it("lists accounts by amount owed, for the shop and for the customer", () => {
    const { shop, product, almaz } = setup();
    order(shop.id, product.id, 1, "cash", OTHER);
    repo.setCreditLimit(shop.id, almaz, 200000);
    repo.setCreditLimit(shop.id, repo.getShopCustomer(shop.id, OTHER)!, 100000);
    const o = order(shop.id, product.id, 1, "credit");
    repo.transitionOrder(o.id, "accepted", OWNER);

    expect(repo.listCreditAccounts(shop.id).map((a) => [a.customer_tg_id, a.balance_cents])).toEqual([
      [ALMAZ, 50000],
      [OTHER, 0],
    ]);
    expect(repo.customerCreditAccounts(ALMAZ)).toMatchObject([{ shop_id: shop.id, balance_cents: 50000, limit_cents: 200000 }]);
    expect(repo.customerCreditAccounts(999)).toEqual([]);
  });

  it("never charges one order twice", () => {
    const { shop, product, almaz } = setup();
    repo.setCreditLimit(shop.id, almaz, 200000);
    const o = order(shop.id, product.id, 1, "credit");
    repo.transitionOrder(o.id, "accepted", OWNER);
    expect(() =>
      db
        .prepare("INSERT INTO credit_entries (shop_id, customer_tg_id, amount_cents, kind, order_id) VALUES (?, ?, ?, 'charge', ?)")
        .run(shop.id, ALMAZ, 50000, o.id),
    ).toThrow(/UNIQUE/);
  });

  it("reports credit sold and collected", () => {
    const { shop, product, almaz } = setup();
    repo.setCreditLimit(shop.id, almaz, 200000);
    const o = order(shop.id, product.id, 2, "credit");
    repo.transitionOrder(o.id, "accepted", OWNER);
    repo.transitionOrder(o.id, "done", OWNER);
    repo.recordCreditPayment(shop.id, ALMAZ, 30000, OWNER);

    const r = buildShopReport(repo, shop.id, "today");
    expect(r.creditSoldCents).toBe(100000);
    expect(r.creditCollectedCents).toBe(30000);
    expect(repo.reportCredit(shop.id, periodRange("lastmonth"))).toEqual({ soldCents: 0, collectedCents: 0 });
  });
});
