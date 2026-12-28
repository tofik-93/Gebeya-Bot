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

### Online payment with Chapa (optional)

Without Chapa settings the bot offers cash on delivery only. To let customers pay with Telebirr, CBE Birr, M-Pesa or a card:

1. Create an account at [dashboard.chapa.co](https://dashboard.chapa.co) and copy the **test** secret key (Settings → API).
2. Put it in `.env` as `CHAPA_SECRET_KEY` and restart. Checkout now shows **💵 Cash on delivery** and **💳 Pay now**.
3. That is enough to work: every minute the bot asks Chapa about open payments. For instant confirmation, also give Chapa a way to reach the bot:
   - Run a tunnel such as `ngrok http 3000` or `cloudflared tunnel --url http://localhost:3000` and put its HTTPS address in `PUBLIC_URL`.
   - In Chapa's dashboard → Webhooks, set the URL to `PUBLIC_URL/chapa/webhook` and choose a secret hash; put the same hash in `CHAPA_WEBHOOK_SECRET`.
4. Test numbers that always succeed: `0900123456`, `0900112233`, `0900881111` (telebirr, CBE Birr; OTP `12345` for Awash/Amole), `0700123456` (M-Pesa).

How it works: an online order waits as **💳 Waiting for payment** and reaches the shop only once paid. A payment counts only after Chapa's verify API confirms it for the right amount (webhooks, callbacks and the customer's **I have paid** button just trigger that check). Orders not paid within `PAYMENT_TIMEOUT_MIN` (30) minutes are cancelled and their stock returned. If a paid order is rejected or cancelled, or a payment arrives too late, operators get a **Refund due** message: refund it in the Chapa dashboard, then tap its button in `/refunds`; the customer is told.

Before going live: switch to the live key, run the bot on a server with a fixed HTTPS address, and keep `CHAPA_WEBHOOK_SECRET` set.

## Running it on a server

To keep the bot running all the time, see [DEPLOY.md](DEPLOY.md): Docker on a small VPS, automatic restarts, nightly database backups (`BACKUP_HOUR`, `BACKUP_KEEP`), and optional HTTPS for Chapa webhooks.

## Using the bot

| Who | How |
|---|---|
| Operator | `/addshop Shop name \| owner id` creates a shop and returns its customer link. `/shops` lists shops; tap one to switch it on or off. `/report [today\|7d\|month\|lastmonth]` shows sales of all shops. `/refunds` lists online payments to refund. |
| Shop owner | Press Start in the bot once so it can message you. `/myshop` → add products, edit names and prices, mark products available or unavailable, set stock counts (**🔢 Set stock**; send `-` to stop counting), add a photo to a product (**🖼 Add photo**, then send the picture), put products in categories (**🏷 Category**, then type a name such as Drinks; `-` removes it), see open orders. **🚚 Delivery fee** sets a fee added to every order and a minimum order (send `0` for free delivery or no minimum). **🕘 Opening hours** sets the daily hours in Addis Ababa 24-hour time (`8:00-20:00`, or `18:00-02:00` past midnight; `-` = all day) and the closed weekdays; outside them customers can browse but not order. New orders arrive as messages with **Accept** / **Reject**, then **🚚 Out for delivery** (with an optional note such as “about 20 minutes”) and **🏁 Delivered**. **💳 Credit** lets trusted customers pay later: pick a customer who has ordered before, set how much they may owe, record repayments, or pause their credit. **📊 Reports** shows completed orders, revenue, average order, top products and revenue per day, with a CSV export. |
| Customer | Open the shop link → Products (pick a category, 📋 All products, or 🔍 Search; `/search coffee` also works) → tap to add (🖼 next to a product shows its photo) → Cart (➖ ➕ 🗑) → Checkout → share phone → send location or type an address → Confirm. The cart and summary show the items, the delivery fee and the total; below the shop's minimum order, checkout is refused. You get a message at every step. `/orders` (or **📦 My orders**) shows each order's timeline, and a pending order can be cancelled. Customers with credit at a shop also see **🧾 Pay later** at checkout, and `/credit` shows what they owe. |

`/cancel` stops any step in progress, `/language` switches between English and አማርኛ, and `/help` lists the commands. New users choose their language on their first `/start`.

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
| FR17 Order tracking (v2) | statuses and timeline in [src/db/repo.ts](src/db/repo.ts); customer `/orders` in [src/handlers/customer.ts](src/handlers/customer.ts) |
| FR18 Sales reports (v2) | [src/reports.ts](src/reports.ts), [src/db/reports.ts](src/db/reports.ts) |
| FR19 Stock counts (v2) | stock taken and returned in [src/db/repo.ts](src/db/repo.ts); low-stock alert in [src/notify.ts](src/notify.ts) |
| FR20 Amharic (v2) | [src/i18n/](src/i18n/): `en.ts` (source of truth), `am.ts` |
| FR21 Chapa payment (v2) | [src/payments/](src/payments/), web server in [src/server.ts](src/server.ts) |
| FR22 Customer credit (v2) | ledger and limits in [src/db/repo.ts](src/db/repo.ts); owner screens in [src/handlers/owner.ts](src/handlers/owner.ts) |
| FR23 Product photos | `products.photo_file_id`; owner **🖼 Add photo** in [src/handlers/owner.ts](src/handlers/owner.ts), customer 🖼 button in [src/handlers/customer.ts](src/handlers/customer.ts) |
| FR24 Delivery fee and minimum order | `checkoutTotals` and the check in `placeOrder` in [src/db/repo.ts](src/db/repo.ts); owner **🚚 Delivery fee** screen |
| FR25 Categories and search | [src/catalog.ts](src/catalog.ts); customer views in [src/handlers/customer.ts](src/handlers/customer.ts), owner **🏷 Category** in [src/handlers/owner.ts](src/handlers/owner.ts) |
| FR26 Opening hours | [src/hours.ts](src/hours.ts); checked at checkout and in `placeOrder`; owner **🕘 Opening hours** in [src/handlers/owner.ts](src/handlers/owner.ts) |

## Notes

- Prices are stored in cents (santim) and shown in ETB. Times are shown and reports are grouped in Addis Ababa time (UTC+3).
- The database schema is upgraded automatically on start by [src/db/migrations.ts](src/db/migrations.ts). To change the schema, add a new step there; never edit a step that has shipped.
- Stock is optional per product. When counted, it is taken when an order is placed and given back if the order is rejected or cancelled. Sold-out products are hidden from customers, "only N left" shows at 5 or fewer, and the owner is warned at 3 or fewer.
- The order keeps the product names and prices at the moment it was placed, so later price changes do not alter old orders.
- An owner who has never pressed Start cannot receive order alerts; the operator is warned when this happens on `/addshop`.
- Languages: every text lives in [src/i18n/en.ts](src/i18n/en.ts) and [src/i18n/am.ts](src/i18n/am.ts). A missing or extra key fails the build, and tests check placeholders and HTML tags. Messages to another person (owner or customer) use that person's language. Product and shop names are shown as typed. **The Amharic texts are a draft: have a native speaker review them before release.** To add a language (for example Afaan Oromo), copy `am.ts`, translate it, and add it in [src/i18n/index.ts](src/i18n/index.ts) and the `users.lang` check in a new migration.
- Credit: the balance is always the sum of the ledger (charges minus repayments), never a stored number. A credit order is charged when the shop accepts it, so rejected or cancelled orders cost nothing; orders still waiting for the shop already count against the limit.
