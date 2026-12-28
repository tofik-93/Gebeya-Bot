import type { DB } from "./db.js";
import { UserError } from "../errors.js";
import { MAX_QTY } from "../validate.js";
import { createReportQueries } from "./reports.js";
import { isLang, type Lang } from "../i18n/index.js";
import { isOpenAt } from "../hours.js";

export interface Shop {
  id: number;
  name: string;
  owner_tg_id: number;
  is_open: 0 | 1;
  /** Added to every order; 0 = free delivery. */
  delivery_fee_cents: number;
  /** Smallest items total a customer may order; 0 = no minimum. */
  min_order_cents: number;
  /** Opening time in Addis Ababa, minutes from midnight; null = open all day. */
  open_min: number | null;
  /** Closing time; earlier than open_min when the shop is open past midnight. */
  close_min: number | null;
  /** Closed weekdays as digits, 0 = Sunday … 6 = Saturday; "" = none. */
  closed_days: string;
  created_at: string;
}

export interface Product {
  id: number;
  shop_id: number;
  name: string;
  price_cents: number;
  is_available: 0 | 1;
  /** null = stock is not tracked for this product. */
  stock: number | null;
  /** Telegram file id of the product photo, or null. */
  photo_file_id: string | null;
  /** Category name chosen by the owner, or null. */
  category: string | null;
  created_at: string;
}

export interface CartLine {
  product_id: number;
  name: string;
  price_cents: number;
  /** 1 only if the owner marked it available and it is not sold out. */
  is_available: 0 | 1;
  stock: number | null;
  qty: number;
}

/** Customers see "only N left" at or below this. */
export const FEW_LEFT = 5;
/** The owner is warned when stock drops to or below this. */
export const LOW_STOCK = 3;

/** True if the cart wants more than is in stock. */
export function overStock(l: { qty: number; stock: number | null }): boolean {
  return l.stock !== null && l.qty > l.stock;
}

export type OrderStatus =
  | "awaiting_payment"
  | "pending"
  | "accepted"
  | "on_the_way"
  | "rejected"
  | "done"
  | "cancelled";

export type PaymentMethod = "cash" | "chapa" | "credit";
export type PaymentStatus = "unpaid" | "pending" | "paid" | "failed" | "refund_due" | "refunded";

export interface Payment {
  tx_ref: string;
  order_id: number;
  amount_cents: number;
  currency: string;
  status: "pending" | "success" | "failed";
  checkout_url: string | null;
  chapa_reference: string | null;
  verify_json: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreditAccount {
  shop_id: number;
  customer_tg_id: number;
  customer_name: string;
  phone: string | null;
  limit_cents: number;
  active: 0 | 1;
  created_at: string;
  updated_at: string;
}

/** An account with its current balance (what the customer owes). */
export interface CreditAccountView extends CreditAccount {
  balance_cents: number;
}

export interface CreditEntry {
  id: number;
  shop_id: number;
  customer_tg_id: number;
  amount_cents: number;
  kind: "charge" | "payment" | "adjustment";
  order_id: number | null;
  note: string | null;
  created_by: number | null;
  created_at: string;
}

export interface ShopCustomer {
  customer_tg_id: number;
  customer_name: string;
  phone: string;
}

/** Result of recording a confirmed online payment. */
export type PaidResult =
  | { kind: "paid"; order: Order } // the order now goes to the shop
  | { kind: "already"; order: Order } // this payment was recorded before (duplicate webhook)
  | { kind: "late"; order: Order } // paid after the order was cancelled or expired: refund due
  | { kind: "duplicate"; order: Order }; // a second payment for an order already paid: refund that payment

export interface Order {
  id: number;
  shop_id: number;
  customer_tg_id: number;
  customer_name: string;
  phone: string;
  lat: number | null;
  lng: number | null;
  address_text: string | null;
  /** Includes the delivery fee. */
  total_cents: number;
  delivery_fee_cents: number;
  status: OrderStatus;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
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
  /**
   * Default cash. Online (chapa) orders start as awaiting_payment and reach the shop once paid.
   * Credit orders are charged to the customer's account when the shop accepts them.
   */
  paymentMethod?: "cash" | "chapa" | "credit";
  /** The time to check opening hours against (for tests); default now. */
  now?: number;
}

/** Allowed order status changes (FR8, FR9, order tracking). */
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  awaiting_payment: ["pending", "cancelled"],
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

export interface Totals {
  /** The items. */
  subtotal: number;
  fee: number;
  /** Items plus delivery: what the customer pays. */
  total: number;
  /** How much more the customer must add to reach the shop's minimum order (0 = enough). */
  short: number;
}

/** What a cart costs at this shop, with the delivery fee and the minimum order. */
export function checkoutTotals(shop: Pick<Shop, "delivery_fee_cents" | "min_order_cents">, lines: CartLine[]): Totals {
  const subtotal = cartTotal(lines);
  const fee = subtotal > 0 ? shop.delivery_fee_cents : 0;
  return { subtotal, fee, total: subtotal + fee, short: Math.max(0, shop.min_order_cents - subtotal) };
}

export type Repo = ReturnType<typeof createRepo>;

export function createRepo(db: DB) {
  const q = {
    getUserLang: db.prepare("SELECT lang FROM users WHERE tg_id = ?"),
    setUserLang: db.prepare(`
      INSERT INTO users (tg_id, lang) VALUES (?, ?)
      ON CONFLICT (tg_id) DO UPDATE SET lang = excluded.lang, updated_at = datetime('now')`),
    insertShop: db.prepare("INSERT INTO shops (name, owner_tg_id) VALUES (?, ?)"),
    getShop: db.prepare("SELECT * FROM shops WHERE id = ?"),
    listShops: db.prepare("SELECT * FROM shops ORDER BY id"),
    listOpenShops: db.prepare("SELECT * FROM shops WHERE is_open = 1 ORDER BY name"),
    listShopsByOwner: db.prepare("SELECT * FROM shops WHERE owner_tg_id = ? ORDER BY id"),
    setShopOpen: db.prepare("UPDATE shops SET is_open = ? WHERE id = ?"),
    setDeliveryFee: db.prepare("UPDATE shops SET delivery_fee_cents = ? WHERE id = ?"),
    setMinOrder: db.prepare("UPDATE shops SET min_order_cents = ? WHERE id = ?"),
    setShopHours: db.prepare("UPDATE shops SET open_min = ?, close_min = ? WHERE id = ?"),
    setClosedDays: db.prepare("UPDATE shops SET closed_days = ? WHERE id = ?"),

    insertProduct: db.prepare("INSERT INTO products (shop_id, name, price_cents) VALUES (?, ?, ?)"),
    getProduct: db.prepare("SELECT * FROM products WHERE id = ?"),
    listProducts: db.prepare("SELECT * FROM products WHERE shop_id = ? ORDER BY name"),
    listAvailableProducts: db.prepare(
      "SELECT * FROM products WHERE shop_id = ? AND is_available = 1 AND (stock IS NULL OR stock > 0) ORDER BY name",
    ),
    setProductName: db.prepare("UPDATE products SET name = ? WHERE id = ?"),
    setProductPrice: db.prepare("UPDATE products SET price_cents = ? WHERE id = ?"),
    setProductAvailable: db.prepare("UPDATE products SET is_available = ? WHERE id = ?"),
    setProductStock: db.prepare("UPDATE products SET stock = ? WHERE id = ?"),
    setProductPhoto: db.prepare("UPDATE products SET photo_file_id = ? WHERE id = ?"),
    setProductCategory: db.prepare("UPDATE products SET category = ? WHERE id = ?"),
    takeStock: db.prepare("UPDATE products SET stock = stock - ? WHERE id = ? AND stock IS NOT NULL AND stock >= ?"),
    returnStock: db.prepare(`
      UPDATE products SET stock = stock + (
        SELECT qty FROM order_items WHERE order_id = ? AND product_id = products.id AND stock_taken = 1)
      WHERE stock IS NOT NULL
        AND id IN (SELECT product_id FROM order_items WHERE order_id = ? AND stock_taken = 1)`),
    lowStockInOrder: db.prepare(`
      SELECT p.* FROM order_items oi JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = ? AND oi.stock_taken = 1 AND p.stock IS NOT NULL AND p.stock <= ?
      ORDER BY p.stock, p.name`),

    getCart: db.prepare(`
      SELECT c.product_id, p.name, p.price_cents, p.stock, c.qty,
             CASE WHEN p.is_available = 1 AND (p.stock IS NULL OR p.stock > 0) THEN 1 ELSE 0 END AS is_available
      FROM cart_items c JOIN products p ON p.id = c.product_id
      WHERE c.user_tg_id = ? AND c.shop_id = ?
      ORDER BY p.name`),
    getCartQty: db.prepare("SELECT qty FROM cart_items WHERE user_tg_id = ? AND product_id = ?"),
    upsertCart: db.prepare(`
      INSERT INTO cart_items (user_tg_id, shop_id, product_id, qty) VALUES (?, ?, ?, ?)
      ON CONFLICT (user_tg_id, product_id) DO UPDATE SET qty = excluded.qty`),
    deleteCartItem: db.prepare("DELETE FROM cart_items WHERE user_tg_id = ? AND product_id = ?"),
    clearCart: db.prepare("DELETE FROM cart_items WHERE user_tg_id = ? AND shop_id = ?"),
    restoreCart: db.prepare(`
      INSERT INTO cart_items (user_tg_id, shop_id, product_id, qty)
        SELECT o.customer_tg_id, o.shop_id, oi.product_id, oi.qty
        FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.order_id = ?
      ON CONFLICT (user_tg_id, product_id) DO UPDATE SET qty = MIN(99, cart_items.qty + excluded.qty)`),

    insertOrder: db.prepare(`
      INSERT INTO orders (shop_id, customer_tg_id, customer_name, phone, lat, lng, address_text, total_cents,
                          delivery_fee_cents, status, payment_method, payment_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    setPaymentStatus: db.prepare("UPDATE orders SET payment_status = ?, updated_at = datetime('now') WHERE id = ?"),
    insertPayment: db.prepare("INSERT INTO payments (tx_ref, order_id, amount_cents) VALUES (?, ?, ?)"),
    setCheckoutUrl: db.prepare("UPDATE payments SET checkout_url = ? WHERE tx_ref = ?"),
    getPayment: db.prepare("SELECT * FROM payments WHERE tx_ref = ?"),
    latestPayment: db.prepare("SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1"),
    pendingPayments: db.prepare(`
      SELECT p.* FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE p.status = 'pending' AND o.status = 'awaiting_payment' ORDER BY p.created_at`),
    expiredOrders: db.prepare(
      "SELECT * FROM orders WHERE status = 'awaiting_payment' AND created_at < ? ORDER BY id",
    ),
    finishPayment: db.prepare(`
      UPDATE payments SET status = ?, chapa_reference = COALESCE(?, chapa_reference), verify_json = ?,
                          updated_at = datetime('now')
      WHERE tx_ref = ?`),
    getCreditAccount: db.prepare("SELECT * FROM credit_accounts WHERE shop_id = ? AND customer_tg_id = ?"),
    upsertCreditAccount: db.prepare(`
      INSERT INTO credit_accounts (shop_id, customer_tg_id, customer_name, phone, limit_cents) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (shop_id, customer_tg_id) DO UPDATE SET
        limit_cents = excluded.limit_cents, active = 1, updated_at = datetime('now')`),
    setCreditActive: db.prepare(
      "UPDATE credit_accounts SET active = ?, updated_at = datetime('now') WHERE shop_id = ? AND customer_tg_id = ?",
    ),
    creditBalance: db.prepare(
      "SELECT COALESCE(SUM(amount_cents), 0) AS cents FROM credit_entries WHERE shop_id = ? AND customer_tg_id = ?",
    ),
    // Credit orders placed but not yet accepted also use up the limit, so several orders cannot overshoot it.
    creditOnHold: db.prepare(`
      SELECT COALESCE(SUM(total_cents), 0) AS cents FROM orders
      WHERE shop_id = ? AND customer_tg_id = ? AND payment_method = 'credit' AND status = 'pending'`),
    listCreditAccounts: db.prepare(`
      SELECT a.*, COALESCE((SELECT SUM(amount_cents) FROM credit_entries e
                            WHERE e.shop_id = a.shop_id AND e.customer_tg_id = a.customer_tg_id), 0) AS balance_cents
      FROM credit_accounts a WHERE a.shop_id = ?
      ORDER BY balance_cents DESC, a.customer_name`),
    customerCreditAccounts: db.prepare(`
      SELECT a.*, COALESCE((SELECT SUM(amount_cents) FROM credit_entries e
                            WHERE e.shop_id = a.shop_id AND e.customer_tg_id = a.customer_tg_id), 0) AS balance_cents
      FROM credit_accounts a WHERE a.customer_tg_id = ? ORDER BY a.shop_id`),
    creditEntries: db.prepare(`
      SELECT * FROM credit_entries WHERE shop_id = ? AND customer_tg_id = ? ORDER BY id DESC LIMIT ?`),
    insertCreditEntry: db.prepare(`
      INSERT INTO credit_entries (shop_id, customer_tg_id, amount_cents, kind, order_id, note, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)`),
    shopCustomers: db.prepare(`
      SELECT customer_tg_id, customer_name, phone, MAX(id) AS last_order
      FROM orders WHERE shop_id = ? GROUP BY customer_tg_id ORDER BY last_order DESC LIMIT ?`),
    shopCustomer: db.prepare(`
      SELECT customer_tg_id, customer_name, phone FROM orders
      WHERE shop_id = ? AND customer_tg_id = ? ORDER BY id DESC LIMIT 1`),
    refundsDue: db.prepare(`
      SELECT o.*, s.name AS shop_name,
             (SELECT chapa_reference FROM payments WHERE order_id = o.id AND status = 'success'
              ORDER BY updated_at DESC LIMIT 1) AS chapa_reference
      FROM orders o JOIN shops s ON s.id = o.shop_id
      WHERE o.payment_status = 'refund_due' ORDER BY o.id`),
    insertOrderItem: db.prepare(
      "INSERT INTO order_items (order_id, product_id, name, unit_price_cents, qty, stock_taken) VALUES (?, ?, ?, ?, ?, ?)",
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
    /** Delivery fee added to each new order (0 = free). Orders already placed keep their fee. */
    setDeliveryFee(id: number, cents: number): void {
      q.setDeliveryFee.run(cents, id);
    },
    /** Smallest items total for a new order (0 = no minimum). */
    setMinOrder(id: number, cents: number): void {
      q.setMinOrder.run(cents, id);
    },
    /** Opening hours in minutes from midnight (Addis Ababa), or null to be open all day. */
    setShopHours(id: number, hours: { open: number; close: number } | null): void {
      q.setShopHours.run(hours?.open ?? null, hours?.close ?? null, id);
    },
    /** Closed weekdays as digits, 0 = Sunday … 6 = Saturday. */
    setClosedDays(id: number, days: string): void {
      q.setClosedDays.run(days, id);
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
    /** Sets the stock count, or null to stop tracking stock for the product. */
    setProductStock(id: number, stock: number | null): void {
      q.setProductStock.run(stock, id);
    },
    /** Sets the photo (a Telegram file id), or null to remove it. */
    setProductPhoto(id: number, fileId: string | null): void {
      q.setProductPhoto.run(fileId, id);
    },
    /** Sets the category, or null to remove it. */
    setProductCategory(id: number, category: string | null): void {
      q.setProductCategory.run(category, id);
    },
    /** Tracked products in this order that are now low or sold out. */
    lowStockInOrder(orderId: number): Product[] {
      return q.lowStockInOrder.all(orderId, LOW_STOCK) as Product[];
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
      if (next > MAX_QTY) throw new UserError("err_max_qty", { max: MAX_QTY });
      if (next <= 0) {
        q.deleteCartItem.run(userId, product.id);
        return 0;
      }
      if (delta > 0) {
        if (!product.is_available || product.stock === 0) throw new UserError("err_unavailable", { name: product.name });
        if (product.stock !== null && next > product.stock) {
          throw new UserError("err_only_left", { stock: product.stock, name: product.name });
        }
      }
      q.upsertCart.run(userId, product.shop_id, product.id, next);
      return next;
    },
    removeFromCart(userId: number, productId: number): void {
      q.deleteCartItem.run(userId, productId);
    },
    clearCart(userId: number, shopId: number): void {
      q.clearCart.run(userId, shopId);
    },
    /** Puts an order's items back in the customer's cart (when its online payment could not start). */
    restoreCart(orderId: number): void {
      q.restoreCart.run(orderId);
    },

    // ---------- users (languages) ----------
    getUserLang(tgId: number): Lang | undefined {
      const row = q.getUserLang.get(tgId) as { lang: string } | undefined;
      return isLang(row?.lang) ? row.lang : undefined;
    },
    setUserLang(tgId: number, lang: Lang): void {
      q.setUserLang.run(tgId, lang);
    },
    /** The language to use for a message to someone else: their choice, or English. */
    langOf(tgId: number): Lang {
      return repo.getUserLang(tgId) ?? "en";
    },

    // ---------- orders (FR5–FR9) ----------
    /** Creates the order from the customer's cart in one transaction and empties the cart. */
    placeOrder: db.transaction((o: NewOrder): Order => {
      const lines = repo.getCart(o.customerId, o.shopId);
      if (lines.length === 0) throw new UserError("err_cart_empty");
      const unavailable = lines.filter((l) => !l.is_available);
      if (unavailable.length > 0) {
        throw new UserError("err_not_available_any_more", { names: unavailable.map((l) => l.name).join(", ") });
      }
      const short = lines.filter(overStock);
      if (short.length > 0) {
        throw new UserError("err_not_enough_stock", { names: short.map((l) => `${l.name} (${l.stock})`).join(", ") });
      }
      const hasLocation = o.lat !== undefined && o.lng !== undefined;
      if (!hasLocation && !o.addressText) throw new UserError("err_location_required");

      const shop = repo.getShop(o.shopId);
      if (!shop) throw new UserError("shop_not_found");
      if (!isOpenAt(shop, o.now)) throw new UserError("err_shop_closed_hours");
      const { total, fee, short: missing } = checkoutTotals(shop, lines);
      if (missing > 0) throw new UserError("err_min_order", { min: (shop.min_order_cents / 100).toFixed(2) });
      const online = o.paymentMethod === "chapa";
      const onCredit = o.paymentMethod === "credit";
      if (onCredit) {
        const available = repo.creditAvailable(o.shopId, o.customerId);
        if (available === undefined) throw new UserError("credit_not_allowed");
        if (total > available) throw new UserError("credit_not_enough", { available: (available / 100).toFixed(2) });
      }
      const r = q.insertOrder.run(
        o.shopId,
        o.customerId,
        o.customerName,
        o.phone,
        hasLocation ? o.lat : null,
        hasLocation ? o.lng : null,
        o.addressText ?? null,
        total,
        fee,
        online ? "awaiting_payment" : "pending",
        online ? "chapa" : onCredit ? "credit" : "cash",
        online ? "pending" : "unpaid",
      );
      const orderId = Number(r.lastInsertRowid);
      for (const l of lines) {
        let taken = 0;
        if (l.stock !== null) {
          // Conditional update: fails (and rolls back the whole order) if stock ran out meanwhile.
          if (q.takeStock.run(l.qty, l.product_id, l.qty).changes !== 1) {
            throw new UserError("err_stock_ran_out", { name: l.name });
          }
          taken = 1;
        }
        q.insertOrderItem.run(orderId, l.product_id, l.name, l.price_cents, l.qty, taken);
      }
      q.insertEvent.run(orderId, online ? "awaiting_payment" : "pending", o.customerId, null);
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
    transitionOrder: db.transaction((id: number, to: OrderStatus, byTgId: number | null): Order | undefined => {
      const order = repo.getOrder(id);
      if (!order || !canTransition(order.status, to)) return undefined;
      const r = q.setOrderStatus.run(to, id, order.status);
      if (r.changes !== 1) return undefined;
      q.insertEvent.run(id, to, byTgId, null);
      // A credit order is charged to the customer's account when the shop accepts it.
      if (to === "accepted" && order.payment_method === "credit") {
        q.insertCreditEntry.run(order.shop_id, order.customer_tg_id, order.total_cents, "charge", id, null, byTgId);
      }
      // Stock comes back when an order will not be delivered.
      if (to === "rejected" || to === "cancelled") {
        q.returnStock.run(id, id);
        // Money already taken online must go back to the customer.
        if (order.payment_status === "paid") q.setPaymentStatus.run("refund_due", id);
        else if (order.payment_status === "pending") q.setPaymentStatus.run("failed", id);
      }
      return repo.getOrder(id);
    }),
    // ---------- customer credit ----------
    getCreditAccount(shopId: number, customerId: number): CreditAccount | undefined {
      return q.getCreditAccount.get(shopId, customerId) as CreditAccount | undefined;
    },
    /** Gives (or changes) credit for a customer of the shop, and switches it on. */
    setCreditLimit(shopId: number, customer: ShopCustomer, limitCents: number): CreditAccount {
      q.upsertCreditAccount.run(shopId, customer.customer_tg_id, customer.customer_name, customer.phone, limitCents);
      return repo.getCreditAccount(shopId, customer.customer_tg_id)!;
    },
    setCreditActive(shopId: number, customerId: number, active: boolean): void {
      q.setCreditActive.run(active ? 1 : 0, shopId, customerId);
    },
    /** What the customer owes the shop now (accepted credit orders minus repayments). */
    creditBalance(shopId: number, customerId: number): number {
      return (q.creditBalance.get(shopId, customerId) as { cents: number }).cents;
    },
    /** How much more the customer may buy on credit, or undefined if they have no active credit. */
    creditAvailable(shopId: number, customerId: number): number | undefined {
      const account = repo.getCreditAccount(shopId, customerId);
      if (!account?.active) return undefined;
      const held = (q.creditOnHold.get(shopId, customerId) as { cents: number }).cents;
      return Math.max(0, account.limit_cents - repo.creditBalance(shopId, customerId) - held);
    },
    listCreditAccounts(shopId: number): CreditAccountView[] {
      return q.listCreditAccounts.all(shopId) as CreditAccountView[];
    },
    customerCreditAccounts(customerId: number): CreditAccountView[] {
      return q.customerCreditAccounts.all(customerId) as CreditAccountView[];
    },
    listCreditEntries(shopId: number, customerId: number, limit = 10): CreditEntry[] {
      return q.creditEntries.all(shopId, customerId, limit) as CreditEntry[];
    },
    /** The owner received money: lowers the balance. Refuses more than is owed. */
    recordCreditPayment(shopId: number, customerId: number, cents: number, byTgId: number, note?: string): number {
      const balance = repo.creditBalance(shopId, customerId);
      if (!repo.getCreditAccount(shopId, customerId)) throw new UserError("credit_no_account");
      if (cents > balance) throw new UserError("credit_payment_too_much", { owed: (balance / 100).toFixed(2) });
      q.insertCreditEntry.run(shopId, customerId, -cents, "payment", null, note ?? null, byTgId);
      return balance - cents;
    },
    /** Recent customers of a shop (from their orders), newest first. */
    listShopCustomers(shopId: number, limit = 10): ShopCustomer[] {
      return q.shopCustomers.all(shopId, limit) as ShopCustomer[];
    },
    /** A customer who has ordered from this shop, or undefined. */
    getShopCustomer(shopId: number, customerId: number): ShopCustomer | undefined {
      return q.shopCustomer.get(shopId, customerId) as ShopCustomer | undefined;
    },

    // ---------- online payments (Chapa) ----------
    createPayment(txRef: string, orderId: number, amountCents: number): Payment {
      q.insertPayment.run(txRef, orderId, amountCents);
      return repo.getPayment(txRef)!;
    },
    setCheckoutUrl(txRef: string, url: string): void {
      q.setCheckoutUrl.run(url, txRef);
    },
    getPayment(txRef: string): Payment | undefined {
      return q.getPayment.get(txRef) as Payment | undefined;
    },
    latestPayment(orderId: number): Payment | undefined {
      return q.latestPayment.get(orderId) as Payment | undefined;
    },
    /** Payments still waiting for Chapa, on orders still waiting for payment. */
    listPendingPayments(): Payment[] {
      return q.pendingPayments.all() as Payment[];
    },
    /** Orders waiting for payment that were placed before this UTC time. */
    listExpiredAwaiting(beforeUtc: string): Order[] {
      return q.expiredOrders.all(beforeUtc) as Order[];
    },
    markPaymentFailed(txRef: string, verifyJson: string): void {
      q.finishPayment.run("failed", null, verifyJson, txRef);
    },
    /**
     * Records a payment that Chapa's verify API confirmed. Idempotent: a second call for the same
     * tx_ref changes nothing. A payment for an order that already expired is marked refund_due.
     */
    markPaid: db.transaction((txRef: string, reference: string | null, verifyJson: string): PaidResult | undefined => {
      const payment = repo.getPayment(txRef);
      if (!payment) return undefined;
      const order = repo.getOrder(payment.order_id)!;
      if (payment.status === "success") return { kind: "already", order };
      q.finishPayment.run("success", reference, verifyJson, txRef);
      if (order.status === "awaiting_payment") {
        q.setPaymentStatus.run("paid", order.id);
        repo.transitionOrder(order.id, "pending", null);
        return { kind: "paid", order: repo.getOrder(order.id)! };
      }
      // A second payment for an order that is already paid and still going: the order stays paid;
      // the operator is told to refund this extra payment.
      if (order.payment_status === "paid" && order.status !== "rejected" && order.status !== "cancelled") {
        return { kind: "duplicate", order };
      }
      // Paid after the order was cancelled or expired: the money goes back.
      q.setPaymentStatus.run("refund_due", order.id);
      return { kind: "late", order: repo.getOrder(order.id)! };
    }),
    listRefundsDue(): (Order & { shop_name: string; chapa_reference: string | null })[] {
      return q.refundsDue.all() as (Order & { shop_name: string; chapa_reference: string | null })[];
    },
    /** The operator refunded the money in the Chapa dashboard. */
    markRefunded(orderId: number): Order | undefined {
      const order = repo.getOrder(orderId);
      if (!order || order.payment_status !== "refund_due") return undefined;
      q.setPaymentStatus.run("refunded", orderId);
      return repo.getOrder(orderId);
    },

    /** Attaches a note (for example a delivery time) to the latest event with this status. */
    setEventNote(orderId: number, status: OrderStatus, note: string): void {
      q.setLastEventNote.run(note, orderId, status);
    },
  };
  return Object.assign(repo, createReportQueries(db));
}
