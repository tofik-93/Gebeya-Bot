// A small web server for Chapa: the webhook (POST /chapa/webhook) and the payment callback
// (/chapa/callback). Both only pass on a tx_ref; the payment service then asks Chapa's verify API.
import { createServer, type IncomingMessage, type Server } from "node:http";
import { validWebhookSignature } from "./payments/chapa.js";

const MAX_BODY = 64 * 1024;

export interface ServerOptions {
  port: number;
  /** Chapa webhook secret hash; when set, webhooks with a bad signature are refused. */
  webhookSecret?: string;
  onTxRef: (txRef: string, source: "webhook" | "callback") => void;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("body too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** Finds the transaction reference in a webhook/callback body or query string. */
export function extractTxRef(body: string, query: URLSearchParams): string | undefined {
  const fromQuery = query.get("trx_ref") ?? query.get("tx_ref");
  let fromBody: unknown;
  try {
    const json = JSON.parse(body) as Record<string, unknown>;
    fromBody = json.tx_ref ?? json.trx_ref ?? (json.data as Record<string, unknown> | undefined)?.tx_ref;
  } catch {
    fromBody = new URLSearchParams(body).get("trx_ref") ?? new URLSearchParams(body).get("tx_ref");
  }
  const ref = (typeof fromBody === "string" && fromBody) || fromQuery || undefined;
  // Our own references look like gebeya-12-a1b2c3d4e5; anything else is ignored.
  return ref && /^[A-Za-z0-9_-]{1,100}$/.test(ref) ? ref : undefined;
}

export function startServer(o: ServerOptions): Server {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (code: number, text: string) => {
      res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(text);
    };
    try {
      if (url.pathname === "/" || url.pathname === "/health") return send(200, "ok");

      if (url.pathname === "/chapa/webhook" && req.method === "POST") {
        const body = await readBody(req);
        if (o.webhookSecret && !validWebhookSignature(o.webhookSecret, body, req.headers)) {
          console.warn("Chapa webhook refused: bad signature");
          return send(401, "bad signature");
        }
        const txRef = extractTxRef(body, url.searchParams);
        send(200, "ok"); // answer quickly; Chapa retries without a 200
        if (txRef) o.onTxRef(txRef, "webhook");
        return;
      }

      if (url.pathname === "/chapa/callback" && (req.method === "GET" || req.method === "POST")) {
        const body = req.method === "POST" ? await readBody(req) : "";
        const txRef = extractTxRef(body, url.searchParams);
        send(200, "ok");
        if (txRef) o.onTxRef(txRef, "callback");
        return;
      }

      send(404, "not found");
    } catch (err) {
      console.error("Web server error:", err);
      if (!res.headersSent) send(400, "bad request");
    }
  });
  server.listen(o.port, () => console.log(`Payment web server listening on port ${o.port}`));
  return server;
}
