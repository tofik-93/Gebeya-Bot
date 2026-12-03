import type { DB } from "./db.js";
import { UserError } from "../errors.js";
import { MAX_QTY } from "../validate.js";
import { createReportQueries } from "./reports.js";

export interface Shop {
  id: number;
  name: string;
  owner_tg_id: number;
  is_open: 0 | 1;
  created_at: string;
}

export interface Product {
  id: number;
  shop_id: number;
  name: string;
  price_cents: number;
  is_available: 0 | 1;
  created_at: string;
}

export interface CartLine {
  product_id: number;
  name: string;
  price_cents: number;
  is_available: 0 | 1;
  qty: number;
}

export type OrderStatus = "pending" | "accepted" | "on_the_way" | "rejected" | "done" | "cancelled";

export interface Order {
  id: number;
  shop_id: number;
  customer_tg_id: number;
  customer_name: string;
  phone: string;
  lat: number | null;
  lng: number | null;
  address_text: string | null;
  total_cents: number;
  status: OrderStatus;
  created_at: string;
  updated_at: string;
}

export interface OrderWithShop extends Order {
  shop_name: string;
}

export interface OrderEvent {
  id: number;
  order_id: number;
  status: OrderStatus;
  by_tg_id: number | null;
  note: string | null;
  at: string;
}

export interface OrderItem {
  order_id: number;
  product_id: number;
  name: string;
  unit_price_cents: number;
  qty: number;
}

export interface NewOrder {
  shopId: number;
  customerId: number;
  customerName: string;
  phone: string;
  lat?: number;
  lng?: number;
  addressText?: string;
}

/** Allowed order status changes (FR8, FR9, order tracking). */
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ["accepted", "rejected", "cancelled"],
  accepted: ["on_the_way", "done"],
  on_the_way: ["done"],
  rejected: [],
  done: [],
  cancelled: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function cartTotal(lines: CartLine[]): number {
  return lines.filter((l) => l.is_available).reduce((sum, l) => sum + l.price_cents * l.qty, 0);
}

export type Repo = ReturnType<typeof createRepo>;

export function createRepo(db: DB) {
  const q = {
    insertShop: db.prepare("INSERT INTO shops (name, owner_tg_id) VALUES (?, ?)"),
    getShop: db.prepare("SELECT * FROM shops WHERE id = ?"),
    listShops: db.prepare("SELECT * FROM shops ORDER BY id"),
    listOpenShops: db.prepare("SELECT * FROM shops WHERE is_open = 1 ORDER BY name"),
    listShopsByOwner: db.prepare("SELECT * FROM shops WHERE owner_tg_id = ? ORDER BY id"),
    setShopOpen: db.prepare("UPDATE shops SET is_open = ? WHERE id = ?"),

    insertProduct: db.prepare("INSERT INTO products (shop_id, name, price_cents) VALUES (?, ?, ?)"),
    getProduct: db.prepare("SELECT * FROM products WHERE id = ?"),
    listProducts: db.prepare("SELECT * FROM products WHERE shop_id = ? ORDER BY name"),
    listAvailableProducts: db.prepare(
      "SELECT * FROM products WHERE shop_id = ? AND is_available = 1 ORDER BY name",
    ),
    setProductName: db.prepare("UPDATE products SET name = ? WHERE id = ?"),
    setProductPrice: db.prepare("UPDATE products SET price_cents = ? WHERE id = ?"),
    setProductAvailable: db.prepare("UPDATE products SET is_available = ? WHERE id = ?"),

    getCart: db.prepare(`
      SELECT c.product_id, p.name, p.price_cents, p.is_available, c.qty
      FROM cart_items c JOIN products p ON p.id = c.product_id
      WHERE c.user_tg_id = ? AND c.shop_id = ?
      ORDER BY p.name`),
    getCartQty: db.prepare("SELECT qty FROM cart_items WHERE user_tg_id = ? AND product_id = ?"),
    upsertCart: db.prepare(`
      INSERT INTO cart_items (user_tg_id, shop_id, product_id, qty) VALUES (?, ?, ?, ?)
      ON CONFLICT (user_tg_id, product_id) DO UPDATE SET qty = excluded.qty`),
    deleteCartItem: db.prepare("DELETE FROM cart_items WHERE user_tg_id = ? AND product_id = ?"),
    clearCart: db.prepare("DELETE FROM cart_items WHERE user_tg_id = ? AND shop_id = ?"),

    insertOrder: db.prepare(`
      INSERT INTO orders (shop_id, customer_tg_id, customer_name, phone, lat, lng, address_text, total_cents)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    insertOrderItem: db.prepare(
      "INSERT INTO order_items (order_id, product_id, name, unit_price_cents, qty) VALUES (?, ?, ?, ?, ?)",
    ),
    getOrder: db.prepare("SELECT * FROM orders WHERE id = ?"),
    getOrderItems: db.prepare("SELECT * FROM order_items WHERE order_id = ? ORDER BY name"),
    listActiveOrders: db.prepare(
      "SELECT * FROM orders WHERE shop_id = ? AND status IN ('pending', 'accepted', 'on_the_way') ORDER BY id",
    ),
    listCustomerOrders: db.prepare(`
      SELECT o.*, s.name AS shop_name FROM orders o JOIN shops s ON s.id = o.shop_id
      WHERE o.customer_tg_id = ? ORDER BY o.id DESC LIMIT ?`),
    insertEvent: db.prepare("INSERT INTO order_events (order_id, status, by_tg_id, note) VALUES (?, ?, ?, ?)"),
    getEvents: db.prepare("SELECT * FROM order_events WHERE order_id = ? ORDER BY id"),
    setLastEventNote: db.prepare(`
      UPDATE order_events SET note = ?
      WHERE id = (SELECT MAX(id) FROM order_events WHERE order_id = ? AND status = ?)`),
    setOrderStatus: db.prepare(
      "UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ? AND status = ?",
    ),
  };

  const repo = {
    // ---------- shops (FR12, FR13) ----------
    createShop(name: string, ownerId: number): Shop {
      const r = q.insertShop.run(name, ownerId);
      return repo.getShop(Number(r.lastInsertRowid))!;
    },
    getShop(id: number): Shop | undefined {
      return q.getShop.get(id) as Shop | undefined;
    },
    listShops(): Shop[] {
      return q.listShops.all() as Shop[];
    },
    listOpenShops(): Shop[] {
      return q.listOpenShops.all() as Shop[];
    },
    listShopsByOwner(ownerId: number): Shop[] {
      return q.listShopsByOwner.all(ownerId) as Shop[];
    },
    setShopOpen(id: number, open: boolean): void {
      q.setShopOpen.run(open ? 1 : 0, id);
    },

    // ---------- products (FR10, FR11) ----------
    addProduct(shopId: number, name: string, priceCents: number): Product {
      const r = q.insertProduct.run(shopId, name, priceCents);
      return repo.getProduct(Number(r.lastInsertRowid))!;
    },
    getProduct(id: number): Product | undefined {
      return q.getProduct.get(id) as Product | undefined;
    },
    listProducts(shopId: number, onlyAvailable = false): Product[] {
      return (onlyAvailable ? q.listAvailableProducts : q.listProducts).all(shopId) as Product[];
    },
    renameProduct(id: number, name: string): void {
      q.setProductName.run(name, id);
    },
    setProductPrice(id: number, priceCents: number): void {
      q.setProductPrice.run(priceCents, id);
    },
    setProductAvailable(id: number, available: boolean): void {
      q.setProductAvailable.run(available ? 1 : 0, id);
    },

    // ---------- cart (FR3) ----------
    getCart(userId: number, shopId: number): CartLine[] {
      return q.getCart.all(userId, shopId) as CartLine[];
    },
    cartCount(userId: number, shopId: number): number {
      return repo.getCart(userId, shopId).reduce((n, l) => n + l.qty, 0);
    },
    /** Changes a cart line by delta and returns the new quantity (0 = removed). */
    changeQty(userId: number, product: Product, delta: number): number {
      const row = q.getCartQty.get(userId, product.id) as { qty: number } | undefined;
      const current = row?.qty ?? 0;
      const next = current + delta;
      if (next > MAX_QTY) throw new UserError(`You can order at most ${MAX_QTY} of one product.`);
      if (next <= 0) {
        q.deleteCartItem.run(userId, product.id);
        return 0;
      }
      if (delta > 0 && !product.is_available) throw new UserError("This product is not available right now.");
      q.upsertCart.run(userId, product.shop_id, product.id, next);
      return next;
    },
    removeFromCart(userId: number, productId: number): void {
      q.deleteCartItem.run(userId, productId);
    },
    clearCart(userId: number, shopId: number): void {
      q.clearCart.run(userId, shopId);
    },

    // ---------- orders (FR5–FR9) ----------
    /** Creates the order from the customer's cart in one transaction and empties the cart. */
    placeOrder: db.transaction((o: NewOrder): Order => {
      const lines = repo.getCart(o.customerId, o.shopId);
      if (lines.length === 0) throw new UserError("Your cart is empty.");
      const unavailable = lines.filter((l) => !l.is_available);
      if (unavailable.length > 0) {
        throw new UserError(
          `Not available any more: ${unavailable.map((l) => l.name).join(", ")}. Please remove it from your cart.`,
        );
      }
      const hasLocation = o.lat !== undefined && o.lng !== undefined;
      if (!hasLocation && !o.addressText) throw new UserError("A delivery location is required.");

      const total = cartTotal(lines);
      const r = q.insertOrder.run(
        o.shopId,
        o.customerId,
        o.customerName,
        o.phone,
        hasLocation ? o.lat : null,
        hasLocation ? o.lng : null,
        o.addressText ?? null,
        total,
      );
      const orderId = Number(r.lastInsertRowid);
      for (const l of lines) q.insertOrderItem.run(orderId, l.product_id, l.name, l.price_cents, l.qty);
      q.insertEvent.run(orderId, "pending", o.customerId, null);
      q.clearCart.run(o.customerId, o.shopId);
      return repo.getOrder(orderId)!;
    }),
    getOrder(id: number): Order | undefined {
      return q.getOrder.get(id) as Order | undefined;
    },
    getOrderItems(orderId: number): OrderItem[] {
      return q.getOrderItems.all(orderId) as OrderItem[];
    },
    listActiveOrders(shopId: number): Order[] {
      return q.listActiveOrders.all(shopId) as Order[];
    },
    /** The customer's most recent orders across all shops. */
    listCustomerOrders(customerId: number, limit = 10): OrderWithShop[] {
      return q.listCustomerOrders.all(customerId, limit) as OrderWithShop[];
    },
    getOrderEvents(orderId: number): OrderEvent[] {
      return q.getEvents.all(orderId) as OrderEvent[];
    },
    /**
     * Moves an order to a new status if the change is allowed, and records it in the timeline.
     * Returns the updated order, or undefined if it was already handled.
     */
    transitionOrder: db.transaction((id: number, to: OrderStatus, byTgId: number): Order | undefined => {
      const order = repo.getOrder(id);
      if (!order || !canTransition(order.status, to)) return undefined;
      const r = q.setOrderStatus.run(to, id, order.status);
      if (r.changes !== 1) return undefined;
      q.insertEvent.run(id, to, byTgId, null);
      return repo.getOrder(id);
    }),
    /** Attaches a note (for example a delivery time) to the latest event with this status. */
    setEventNote(orderId: number, status: OrderStatus, note: string): void {
      q.setLastEventNote.run(note, orderId, status);
    },
  };
  return Object.assign(repo, createReportQueries(db));
}
