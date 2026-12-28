// FR16: input checks. Every value typed by a user or carried in a button goes through here.
import { z } from "zod";
import { UserError } from "./errors.js";

export const MAX_QTY = 99;
const MAX_PRICE_CENTS = 10_000_000 * 100; // 10 million ETB

const nameSchema = z.string().trim().min(1).max(64);
const idSchema = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const qtySchema = z.number().int().min(1).max(MAX_QTY);

export function parseName(input: string): string {
  const r = nameSchema.safeParse(input);
  if (!r.success) throw new UserError("err_name");
  return r.data.replace(/\s+/g, " ");
}

function parseBirr(input: string): number {
  const clean = input.trim().replace(/,/g, "").replace(/\s*(etb|birr|br|ብር)$/i, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(clean)) {
    throw new UserError("err_price_format");
  }
  const [whole, frac = ""] = clean.split(".");
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (cents > MAX_PRICE_CENTS) throw new UserError("err_price_high");
  return cents;
}

/** Parses a price in birr such as "150", "150.5" or "1,200.75" into cents. */
export function parsePrice(input: string): number {
  const cents = parseBirr(input);
  if (cents <= 0) throw new UserError("err_price_zero");
  return cents;
}

/** An amount in birr that may be 0, such as a delivery fee (0 = free) or a minimum order (0 = none). */
export function parseAmount(input: string): number {
  return parseBirr(input);
}

export function parseQty(input: number): number {
  const r = qtySchema.safeParse(input);
  if (!r.success) throw new UserError("err_qty", { max: MAX_QTY });
  return r.data;
}

export function parseId(input: unknown): number {
  const r = idSchema.safeParse(input);
  if (!r.success) throw new UserError("invalid_request");
  return r.data;
}

/** Accepts Ethiopian and international numbers: +251911223344, 0911223344, 251 91 122 3344. */
export function parsePhone(input: string): string {
  const clean = input.trim().replace(/[\s\-()]/g, "");
  if (!/^\+?\d{9,15}$/.test(clean)) {
    throw new UserError("err_phone");
  }
  return clean;
}

export function parseAddress(input: string): string {
  const clean = input.trim().replace(/\s+/g, " ");
  if (clean.length < 5 || clean.length > 200) {
    throw new UserError("err_address");
  }
  return clean;
}

export function parseLocation(lat: number, lng: number): { lat: number; lng: number } {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new UserError("err_location");
  }
  return { lat, lng };
}

export const MAX_STOCK = 100_000;

/** A stock count: a whole number from 0, or "-" / "off" to stop tracking stock (returns null). */
export function parseStock(input: string): number | null {
  const clean = input.trim().toLowerCase();
  if (clean === "-" || clean === "off" || clean === "none") return null;
  if (!/^\d{1,6}$/.test(clean) || Number(clean) > MAX_STOCK) {
    throw new UserError("err_stock", { max: MAX_STOCK });
  }
  return Number(clean);
}

/** A product category such as "Drinks", or "-" / "none" to remove it (returns null). */
export function parseCategory(input: string): string | null {
  const clean = input.trim().replace(/\s+/g, " ");
  if (clean === "-" || clean.toLowerCase() === "none") return null;
  if (clean.length < 1 || clean.length > 32) throw new UserError("err_category");
  return clean;
}

/** What a customer searches for. */
export function parseSearch(input: string): string {
  const clean = input.trim().replace(/\s+/g, " ");
  if (clean.length < 1 || clean.length > 40) throw new UserError("err_search");
  return clean;
}

/** A short message from the owner to the customer, such as an expected delivery time. */
export function parseNote(input: string): string {
  const clean = input.trim().replace(/\s+/g, " ");
  if (clean.length < 1 || clean.length > 200) throw new UserError("err_note");
  return clean;
}

/** Parses "/addshop Shop Name | 123456789". */
export function parseAddShop(input: string): { name: string; ownerId: number } {
  const parts = input.split("|");
  if (parts.length !== 2) {
    throw new UserError("err_addshop_usage");
  }
  const name = parseName(parts[0]);
  const ownerRaw = parts[1].trim();
  if (!/^\d{1,15}$/.test(ownerRaw)) throw new UserError("err_owner_id");
  return { name, ownerId: parseId(ownerRaw) };
}
