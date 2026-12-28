import type { Context, SessionFlavor, StorageAdapter } from "grammy";
import type { DB } from "./db/db.js";
import type { Repo } from "./db/repo.js";
import type { T } from "./i18n/index.js";
import type { PaymentService } from "./payments/service.js";

export type Step =
  // customer checkout (FR4, FR5)
  | "checkout_phone"
  | "checkout_location"
  | "checkout_confirm"
  // customer product search
  | "search"
  // shop owner product management (FR10)
  | "add_name"
  | "add_price"
  | "edit_name"
  | "edit_price"
  | "edit_stock"
  | "edit_photo"
  | "edit_category"
  // shop owner opening hours
  | "edit_hours"
  // shop owner delivery settings
  | "edit_fee"
  | "edit_min"
  // shop owner delivery note (order tracking)
  | "eta_note"
  // shop owner credit (limit for a customer, repayment received)
  | "credit_limit"
  | "credit_payment";

export interface CheckoutDraft {
  phone?: string;
  lat?: number;
  lng?: number;
  addressText?: string;
}

export interface ProductDraft {
  shopId: number;
  productId?: number;
  name?: string;
}

/** What the customer is looking at in the product list. Undefined = the categories (or all products). */
export type Browse =
  | { kind: "all" }
  | { kind: "category"; name: string }
  | { kind: "other" } // products without a category
  | { kind: "search"; query: string };

export interface SessionData {
  /** The shop the customer is currently browsing. */
  shopId?: number;
  step?: Step;
  checkout?: CheckoutDraft;
  draft?: ProductDraft;
  /** The order an owner is writing a delivery note for. */
  noteOrderId?: number;
  /** The credit account an owner is editing. */
  creditDraft?: { shopId: number; customerId: number };
  /** The product list view, kept so adding to the cart redraws the same list. */
  browse?: Browse;
  /** The categories as last shown to the customer; category buttons carry an index into this. */
  categories?: string[];
  /** A /start payload kept while a new user picks their language. */
  pendingStart?: string;
}

export type BotContext = Context &
  SessionFlavor<SessionData> & {
    repo: Repo;
    /** Translates into the user's language. */
    t: T;
    /** Online payment; undefined when Chapa is not set up. */
    pay?: PaymentService;
  };

export function initialSession(): SessionData {
  return {};
}

export function resetFlow(session: SessionData): void {
  session.step = undefined;
  session.checkout = undefined;
  session.draft = undefined;
  session.noteOrderId = undefined;
  session.creditDraft = undefined;
}

/** Keeps grammY sessions in the same SQLite database so they survive restarts. */
export class SqliteSessionStorage<T> implements StorageAdapter<T> {
  private readonly readStmt;
  private readonly writeStmt;
  private readonly deleteStmt;

  constructor(db: DB) {
    this.readStmt = db.prepare("SELECT value FROM sessions WHERE key = ?");
    this.writeStmt = db.prepare(
      "INSERT INTO sessions (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    );
    this.deleteStmt = db.prepare("DELETE FROM sessions WHERE key = ?");
  }

  read(key: string): T | undefined {
    const row = this.readStmt.get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : undefined;
  }

  write(key: string, value: T): void {
    this.writeStmt.run(key, JSON.stringify(value));
  }

  delete(key: string): void {
    this.deleteStmt.run(key);
  }
}
