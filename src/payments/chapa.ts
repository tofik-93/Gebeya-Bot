// Chapa API client (https://developer.chapa.co). Chapa accepts Telebirr, CBE Birr, M-Pesa, other wallets and cards.
// Only two calls are used: initialize (get a checkout link) and verify (ask Chapa whether a payment succeeded).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const API = "https://api.chapa.co/v1";

export interface InitializeRequest {
  txRef: string;
  amountCents: number;
  firstName?: string;
  lastName?: string;
  /** Sent only when it is in Chapa's 10-digit 09xxxxxxxx / 07xxxxxxxx format. */
  phone?: string;
  callbackUrl?: string;
  returnUrl?: string;
}

export type VerifyStatus = "success" | "failed" | "pending";

export interface VerifyResult {
  status: VerifyStatus;
  amountCents?: number;
  currency?: string;
  reference?: string;
  /** Chapa's answer, kept for the record. */
  raw: string;
}

export class ChapaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChapaError";
  }
}

export interface Chapa {
  initialize(req: InitializeRequest): Promise<{ checkoutUrl: string }>;
  verify(txRef: string): Promise<VerifyResult>;
}

/** A unique transaction reference: letters, digits and hyphens only. */
export function newTxRef(orderId: number): string {
  return `gebeya-${orderId}-${randomBytes(5).toString("hex")}`;
}

/** Converts +251911223344 / 251911223344 / 0911223344 to Chapa's 0911223344, or undefined. */
export function chapaPhone(phone: string): string | undefined {
  const digits = phone.replace(/\D/g, "");
  const local = digits.startsWith("251") ? `0${digits.slice(3)}` : digits;
  return /^0[79]\d{8}$/.test(local) ? local : undefined;
}

/** Chapa sends amounts as numbers (100) or strings ("400.00"); converts to cents. */
export function toCents(amount: unknown): number | undefined {
  const n = typeof amount === "number" ? amount : typeof amount === "string" ? Number(amount) : NaN;
  return Number.isFinite(n) ? Math.round(n * 100) : undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

export function createChapa(secretKey: string, fetchImpl: typeof fetch = fetch): Chapa {
  const headers = { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" };

  return {
    async initialize(req) {
      const body: Record<string, unknown> = {
        amount: (req.amountCents / 100).toFixed(2),
        currency: "ETB",
        tx_ref: req.txRef,
      };
      if (req.firstName) body.first_name = req.firstName.slice(0, 50);
      if (req.lastName) body.last_name = req.lastName.slice(0, 50);
      const phone = req.phone && chapaPhone(req.phone);
      if (phone) body.phone_number = phone;
      if (req.callbackUrl) body.callback_url = req.callbackUrl;
      if (req.returnUrl) body.return_url = req.returnUrl;

      const res = await fetchImpl(`${API}/transaction/initialize`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      const json = (await res.json().catch(() => ({}))) as { status?: string; message?: unknown; data?: { checkout_url?: string } };
      const url = json.data?.checkout_url;
      if (!res.ok || json.status !== "success" || !url) {
        const msg = typeof json.message === "string" ? json.message : JSON.stringify(json.message ?? res.status);
        throw new ChapaError(`initialize failed (${res.status}): ${msg}`);
      }
      return { checkoutUrl: url };
    },

    async verify(txRef) {
      const res = await fetchImpl(`${API}/transaction/verify/${encodeURIComponent(txRef)}`, {
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      const text = await res.text();
      let json: { status?: unknown; message?: unknown; data?: Record<string, unknown> | null } = {};
      try {
        json = JSON.parse(text);
      } catch {
        /* not JSON */
      }
      // 404 "Payment not paid yet" / "Transaction not found": not paid (yet).
      if (res.status === 404) return { status: "pending", raw: text };
      if (!res.ok) throw new ChapaError(`verify failed (${res.status}): ${text.slice(0, 200)}`);

      const data = json.data ?? {};
      const payStatus = str(data.status)?.toLowerCase();
      const status: VerifyStatus =
        payStatus === "success" ? "success" : payStatus === "failed" || payStatus === "cancelled" ? "failed" : "pending";
      return {
        status,
        amountCents: toCents(data.amount),
        currency: str(data.currency),
        reference: str(data.reference),
        raw: text,
      };
    },
  };
}

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

const hmac = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("hex");

/**
 * Checks a webhook signature. Chapa's docs describe two headers:
 *  - x-chapa-signature: HMAC-SHA256 of the payload with the webhook secret
 *  - chapa-signature:   HMAC-SHA256 of the secret with the secret
 * One valid header is enough. The payload is tried both as the raw body and as re-serialised JSON,
 * because the docs' example signs JSON.stringify(body).
 * This is a first gate only: a payment is never trusted until Chapa's verify API confirms it.
 */
export function validWebhookSignature(
  secret: string,
  rawBody: string,
  headers: Record<string, string | string[] | undefined>,
): boolean {
  const header = (name: string) => {
    const v = headers[name];
    return (Array.isArray(v) ? v[0] : v)?.trim().toLowerCase();
  };
  const xSig = header("x-chapa-signature");
  const sig = header("chapa-signature");
  if (xSig) {
    const candidates = [hmac(secret, rawBody)];
    try {
      candidates.push(hmac(secret, JSON.stringify(JSON.parse(rawBody))));
    } catch {
      /* not JSON */
    }
    if (candidates.some((c) => safeEqualHex(c, xSig))) return true;
  }
  if (sig && safeEqualHex(hmac(secret, secret), sig)) return true;
  return false;
}
