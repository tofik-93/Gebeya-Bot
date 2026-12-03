# Gebeya Shop Bot (v1)

A Telegram shop bot for small shops: customers browse products, fill a cart and order with delivery details, shop owners accept and complete orders, and operators set up shops. One bot serves every shop; each shop has its own link, such as `https://t.me/<bot>?start=shop_1`.

Built with Node.js, TypeScript, [grammY](https://grammy.dev) and SQLite.

## Setup

1. Create a bot with [@BotFather](https://t.me/BotFather) and copy the token.
2. Find your Telegram user id (for example with [@userinfobot](https://t.me/userinfobot)).
3. Install and configure:

   ```sh
   npm install
   cp .env.example .env   # then set BOT_TOKEN and OPERATOR_IDS
   ```

4. Run:

   ```sh
   npm run dev            # development, restarts on change
   npm run build && npm start   # production
   npm test               # unit tests
   ```

The database is created automatically at `DB_PATH` (default `data/gebeya.db`).

## Using the bot

| Who | How |
|---|---|
| Operator | `/addshop Shop name \| owner id` creates a shop and returns its customer link. `/shops` lists shops; tap one to switch it on or off. |
| Shop owner | Press Start in the bot once so it can message you. `/myshop` → add products, edit names and prices, mark products available or unavailable, see open orders. New orders arrive as messages with **Accept** / **Reject**, then **Mark as done**. |
| Customer | Open the shop link → Products → tap to add → Cart (➖ ➕ 🗑) → Checkout → share phone → send location or type an address → Confirm. You get a message when the shop accepts, rejects or completes the order. |

`/cancel` stops any step in progress and `/help` lists the commands.

## Requirements coverage

| ID | Where |
|---|---|
| FR1–FR5 | [src/handlers/customer.ts](src/handlers/customer.ts) |
| FR6, FR7 | [src/notify.ts](src/notify.ts) |
| FR8–FR11 | [src/handlers/owner.ts](src/handlers/owner.ts) |
| FR12, FR13 | [src/handlers/operator.ts](src/handlers/operator.ts) |
| FR14 | [src/db/schema.ts](src/db/schema.ts), [src/db/repo.ts](src/db/repo.ts) |
| FR15 | [src/middleware/auth.ts](src/middleware/auth.ts) |
| FR16 | [src/validate.ts](src/validate.ts), plus `CHECK` constraints in the schema |

## Notes

- Prices are stored in cents (santim) and shown in ETB.
- The order keeps the product names and prices at the moment it was placed, so later price changes do not alter old orders.
- An owner who has never pressed Start cannot receive order alerts; the operator is warned when this happens on `/addshop`.
- Planned for later versions: Telebirr/Chapa payment, order tracking, Amharic, sales reports, stock counts, customer credit.
