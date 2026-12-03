# Deploying Gebeya Shop Bot on a VPS

This puts the bot on a small Linux server so it runs all the time, restarts by itself after a crash or reboot, and backs up its database every night.

You need:
- A VPS with **Ubuntu 24.04**, 1 GB RAM is enough (Hetzner, DigitalOcean, Contabo, Vultr… about $4–6/month).
- The bot's `.env` values: `BOT_TOKEN`, `OPERATOR_IDS`, and optionally the Chapa settings.
- Optional, for instant Chapa confirmations: a domain or subdomain (for example `pay.yourshop.et`).

Only **one** copy of the bot may run with a given token. Stop `npm run dev` on your laptop once the server is running, or Telegram will refuse one of them.

---

## 1. Create the server and log in

Create the VPS in your provider's dashboard (Ubuntu 24.04, add your SSH key or note the root password). Then, from your computer:

```sh
ssh root@YOUR_SERVER_IP
```

## 2. Install Docker and a firewall

```sh
apt update && apt upgrade -y
curl -fsSL https://get.docker.com | sh

# Allow only SSH and web traffic
ufw allow OpenSSH
ufw allow 80
ufw allow 443
ufw --force enable
```

## 3. Get the code

```sh
git clone https://github.com/tofik-93/Gebeya-Bot.git gebeyabot
cd gebeyabot
```

(If the repository is private, GitHub will ask for your username and a personal access token instead of your password.)

## 4. Create the settings file

```sh
cp .env.example .env
nano .env
```

Fill in at least:

```
BOT_TOKEN=your token from @BotFather
OPERATOR_IDS=your Telegram id
```

Leave `DB_PATH` as it is: in Docker the database lives in a volume at `/app/data`. Save with `Ctrl+O`, `Enter`, exit with `Ctrl+X`.

Protect the file, since it holds your token and keys:

```sh
chmod 600 .env
```

## 5. Start the bot

```sh
docker compose up -d --build
docker compose logs -f bot
```

You should see `@your_bot is running`. Press `Ctrl+C` to stop watching the logs (the bot keeps running). Open the bot in Telegram and send `/start`.

## 6. (Optional) HTTPS for Chapa webhooks

Without this, online payments still work: the bot asks Chapa about open payments every minute. With it, payments are confirmed within seconds.

1. At your domain provider, add an **A record** for a subdomain (e.g. `pay`) pointing to `YOUR_SERVER_IP`. Wait until `ping pay.yourshop.et` shows your server's IP.
2. In `.env` set:
   ```
   DOMAIN=pay.yourshop.et
   PUBLIC_URL=https://pay.yourshop.et
   CHAPA_WEBHOOK_SECRET=a long random text you choose
   ```
3. Start with the HTTPS front (it gets a free certificate automatically):
   ```sh
   docker compose --profile https up -d --build
   ```
4. Check it: open `https://pay.yourshop.et/health` in a browser, it should say `ok`.
5. In the Chapa dashboard → Webhooks: URL `https://pay.yourshop.et/chapa/webhook`, secret hash = the same `CHAPA_WEBHOOK_SECRET`.

From now on, always add `--profile https` to `docker compose up` commands.

---

## Everyday tasks

| Task | Command (run inside `~/gebeyabot`) |
|---|---|
| See the logs | `docker compose logs -f bot` |
| Restart | `docker compose restart bot` |
| Stop | `docker compose down` (data is kept) |
| Change settings | `nano .env`, then `docker compose up -d` |
| Update to the latest code | `git pull && docker compose up -d --build` |
| Is it running? | `docker compose ps` |

Updating is safe: the database is upgraded automatically on start, and it lives in a volume that rebuilds do not touch.

## Backups

Every night at 03:00 (Addis Ababa time) the bot writes a copy of its database to `/app/data/backups/gebeya-YYYY-MM-DD.db` and keeps the last 14 (`BACKUP_HOUR` and `BACKUP_KEEP` in `.env`).

Those copies are on the same server. **Also download one regularly**, so a lost server does not mean lost data:

```sh
# On the server: copy the newest backup out of the volume
docker compose cp bot:/app/data/backups ./backups-copy
ls backups-copy

# On your computer: download it
scp root@YOUR_SERVER_IP:~/gebeyabot/backups-copy/gebeya-2026-12-05.db .
```

### Restoring a backup

```sh
docker compose stop bot
docker compose cp ./backups-copy/gebeya-2026-12-05.db bot:/app/data/gebeya.db
docker compose run --rm --entrypoint sh bot -c "rm -f /app/data/gebeya.db-wal /app/data/gebeya.db-shm"
docker compose start bot
```

## Moving from your laptop to the server

If you already have shops and orders in `data/gebeya.db` on your laptop:

1. Stop the bot on your laptop (`Ctrl+C`).
2. Upload the file: `scp data/gebeya.db root@YOUR_SERVER_IP:~/gebeyabot/`
3. On the server, before or after the first start:
   ```sh
   docker compose up -d --build
   docker compose stop bot
   docker compose cp gebeya.db bot:/app/data/gebeya.db
   docker compose start bot
   ```

## Troubleshooting

- **`Could not connect to Telegram: BOT_TOKEN is not valid`**: check `BOT_TOKEN` in `.env`, then `docker compose up -d`.
- **`409 Conflict: terminated by other getUpdates request`**: the bot is also running somewhere else (your laptop). Stop the other copy.
- **The HTTPS front fails to get a certificate**: the domain's A record must point to this server, and ports 80 and 443 must be open (`ufw status`).
- **Going live with Chapa**: replace the test key with the live key in `.env`, keep `CHAPA_WEBHOOK_SECRET` set, and `docker compose up -d`.
