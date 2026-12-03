import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/db.js";
import { createRepo, type Repo } from "../src/db/repo.js";

const CUSTOMER = 1001;
const OWNER = 2002;
let repo: Repo;

function order() {
  const shop = repo.createShop("Shop", OWNER);
  const p = repo.addProduct(shop.id, "Injera", 2500);
  repo.changeQty(CUSTOMER, p, 2);
  return repo.placeOrder({
    shopId: shop.id, customerId: CUSTOMER, customerName: "C", phone: "0911223344", addressText: "Bole road",
  });
}

beforeEach(() => {
  repo = createRepo(openDb(":memory:"));
});

describe("order tracking", () => {
  it("records every step in the timeline", () => {
    const o = order();
    repo.transitionOrder(o.id, "accepted", OWNER);
    repo.transitionOrder(o.id, "on_the_way", OWNER);
    repo.setEventNote(o.id, "on_the_way", "about 20 minutes");
    repo.transitionOrder(o.id, "done", OWNER);

    const events = repo.getOrderEvents(o.id);
    expect(events.map((e) => e.status)).toEqual(["pending", "accepted", "on_the_way", "done"]);
    expect(events[0].by_tg_id).toBe(CUSTOMER);
    expect(events[2].note).toBe("about 20 minutes");
  });

  it("lets the customer cancel only while pending", () => {
    const a = order();
    expect(repo.transitionOrder(a.id, "cancelled", CUSTOMER)!.status).toBe("cancelled");

    const b = order();
    repo.transitionOrder(b.id, "accepted", OWNER);
    expect(repo.transitionOrder(b.id, "cancelled", CUSTOMER)).toBeUndefined();
    expect(repo.getOrderEvents(b.id)).toHaveLength(2); // no event for the refused change
  });

  it("skips on_the_way when the owner marks delivered directly, but never goes back", () => {
    const o = order();
    repo.transitionOrder(o.id, "accepted", OWNER);
    expect(repo.transitionOrder(o.id, "done", OWNER)!.status).toBe("done");
    expect(repo.transitionOrder(o.id, "on_the_way", OWNER)).toBeUndefined();
  });

  it("lists the customer's orders newest first, with the shop name", () => {
    const a = order();
    const b = order();
    const list = repo.listCustomerOrders(CUSTOMER);
    expect(list.map((o) => o.id)).toEqual([b.id, a.id]);
    expect(list[0].shop_name).toBe("Shop");
    expect(repo.listCustomerOrders(999)).toEqual([]);
  });

  it("keeps on_the_way orders in the owner's open list", () => {
    const o = order();
    repo.transitionOrder(o.id, "accepted", OWNER);
    repo.transitionOrder(o.id, "on_the_way", OWNER);
    expect(repo.listActiveOrders(o.shop_id).map((x) => x.status)).toEqual(["on_the_way"]);
  });
});
