// FR16: input checks. Every value typed by a user or carried in a button goes through here.
import { z } from "zod";
import { UserError } from "./errors.js";

export const MAX_QTY = 99;
const MAX_PRICE_CENTS = 10_000_000 * 100; // 10 million ETB

const nameSchema = z.string().trim().min(1).max(64);
const idSchema = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const qtySchema = z.number().int().min(1).max(MAX_QTY);

export function parseName(input: string, what = "Name"): string {
  const r = nameSchema.safeParse(input);
  if (!r.success) throw new UserError(`${what} must be 1 to 64 characters.`);
  return r.data.replace(/\s+/g, " ");
}

/** Parses a price in birr such as "150", "150.5" or "1,200.75" into cents. */
export function parsePrice(input: string): number {
  const clean = input.trim().replace(/,/g, "").replace(/\s*(etb|birr|br)$/i, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(clean)) {
    throw new UserError("Please send a price as a number, for example 150 or 150.50.");
  }
  const [whole, frac = ""] = clean.split(".");
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (cents <= 0) throw new UserError("The price must be more than zero.");
  if (cents > MAX_PRICE_CENTS) throw new UserError("That price is too high.");
  return cents;
}

export function parseQty(input: number): number {
  const r = qtySchema.safeParse(input);
  if (!r.success) throw new UserError(`Quantity must be a whole number from 1 to ${MAX_QTY}.`);
  return r.data;
}

export function parseId(input: unknown): number {
  const r = idSchema.safeParse(input);
  if (!r.success) throw new UserError("Invalid request.");
  return r.data;
}

/** Accepts Ethiopian and international numbers: +251911223344, 0911223344, 251 91 122 3344. */
export function parsePhone(input: string): string {
  const clean = input.trim().replace(/[\s\-()]/g, "");
  if (!/^\+?\d{9,15}$/.test(clean)) {
    throw new UserError("Please send a valid phone number, for example +251911223344.");
  }
  return clean;
}

export function parseAddress(input: string): string {
  const clean = input.trim().replace(/\s+/g, " ");
  if (clean.length < 5 || clean.length > 200) {
    throw new UserError("Please describe the delivery address in 5 to 200 characters.");
  }
  return clean;
}

export function parseLocation(lat: number, lng: number): { lat: number; lng: number } {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new UserError("That location is not valid.");
  }
  return { lat, lng };
}

/** A short message from the owner to the customer, such as an expected delivery time. */
export function parseNote(input: string): string {
  const clean = input.trim().replace(/\s+/g, " ");
  if (clean.length < 1 || clean.length > 200) throw new UserError("Please keep the note under 200 characters.");
  return clean;
}

/** Parses "/addshop Shop Name | 123456789". */
export function parseAddShop(input: string): { name: string; ownerId: number } {
  const parts = input.split("|");
  if (parts.length !== 2) {
    throw new UserError("Usage: /addshop Shop name | owner Telegram id\nExample: /addshop Abebe Shop | 123456789");
  }
  const name = parseName(parts[0], "Shop name");
  const ownerRaw = parts[1].trim();
  if (!/^\d{1,15}$/.test(ownerRaw)) throw new UserError("The owner id must be a numeric Telegram user id.");
  return { name, ownerId: parseId(ownerRaw) };
}
