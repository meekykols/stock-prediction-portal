# Deploying Prediction Web

Everything runs on **one Linux server** with Docker Compose. Caddy serves both websites with automatic
HTTPS and forwards `/api` to the API. The database is backed up every night, encrypted, to an
S3-compatible bucket (Cloudflare R2, Backblaze B2, AWS S3…).

| Service | What it is | Reachable from the internet |
|---|---|---|
| `caddy` | Customer site (`DOMAIN`), admin console (`ADMIN_DOMAIN`), HTTPS certificates | Yes (80, 443) |
| `api` | Express API, scheduled jobs, Telegram bot, webhooks | Through Caddy only |
| `ml` | Django ML service (predictions, sports models) | No |
| `mongo` | MongoDB 8 with separate app and backup users | No |
| `redis` | Shared cache, rate limits, job locks, Telegram queue | No |
| `backup` | Nightly encrypted backup → bucket; restore tool | No |

## 1. Server

- **Size:** 2 vCPU, 4 GB RAM, 40 GB disk minimum (the ML service and MongoDB need the memory).
  Hetzner, DigitalOcean, Contabo or similar, about $10–25 a month.
- **System:** Ubuntu 24.04 LTS.
- Turn on the provider's **automatic server snapshots** too, if offered: a cheap second layer on top
  of the database backups.

## 2. Domain

Create DNS **A records** pointing to the server's IP address:

| Name | Example |
|---|---|
| your domain | `example.com` |
| `www` | `www.example.com` (redirects to the main domain) |
| admin subdomain | `admin.example.com` |

Wait until they resolve (`ping example.com`) before starting: Caddy needs them to get certificates.

## 3. Install Docker and a firewall

```bash
ssh root@<server-ip>
apt update && apt -y upgrade && apt -y install git ufw unattended-upgrades
curl -fsSL https://get.docker.com | sh
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
```

## 4. Get the code and fill in the settings

```bash
git clone https://github.com/<you>/stock-prediction-portal.git /opt/prediction
cd /opt/prediction/prediction-web/deploy
cp .env.example .env
cp ../backend/.env.example api.env
cp ../django-backend/.env.example ml.env
```

Generate each secret with `openssl rand -hex 24`, then edit the three files (`nano .env`):

- **`.env`**: domains, the email for HTTPS notices, the three database passwords, the backup
  passphrase and the bucket details (step 5).
- **`api.env`**: `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ML_SERVICE_API_KEY`, payment keys (Paystack
  and/or Flutterwave), `TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY`, `API_FOOTBALL_KEY` and the other keys you
  use. You don't need to set `MONGO_URI`, `REDIS_URL`, `ML_SERVICE_URL`, `APP_URL`, `ADMIN_URL`,
  `CLIENT_URLS` or `PORT`: the stack sets those.
- **`ml.env`**: `SECRET_KEY`, the **same** `ML_SERVICE_API_KEY` as in `api.env`, and `API_FOOTBALL_KEY`.
  `DEBUG`, `ALLOWED_HOSTS` and `REDIS_URL` are set by the stack.

These three files hold secrets and are ignored by git. Keep a copy in your password manager.

## 5. Backup bucket

**Cloudflare R2** (10 GB free, then about $0.015/GB a month):

1. Cloudflare dashboard → R2 → Create bucket (e.g. `prediction-backups`).
2. R2 → Manage API tokens → Create token with **Object Read & Write**, limited to that bucket.
3. In `.env`: `BACKUP_S3_PROVIDER=Cloudflare`, `BACKUP_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`,
   `BACKUP_S3_REGION=auto`, the bucket name, and the token's access key ID and secret.

Backblaze B2 or AWS S3 work the same way (examples in `.env.example`).

**`BACKUP_PASSPHRASE` encrypts every backup. Store it in your password manager.** Without it the
backups cannot be opened, and anyone with the bucket but not the passphrase can't read them.

Retention (all adjustable in `.env`): 3 days on the server, 14 daily copies in the bucket, and a
monthly copy (made on the 1st) for 12 months.

## 6. Start

```bash
docker compose up -d --build     # first build takes several minutes (the ML image is large)
docker compose ps                # all services "running" / "healthy"
docker compose logs -f api       # Ctrl+C to stop following
```

Open `https://example.com` and `https://admin.example.com`. Then:

1. **Create your admin account:**
   `docker compose exec api node scripts/create-admin.js --email you@example.com --first Ada --last Obi`
   (it asks for the password).
2. **Payment webhooks**: Paystack dashboard → Settings → API Keys & Webhooks:
   `https://example.com/api/webhooks/paystack`. Flutterwave dashboard → Settings → Webhooks:
   `https://example.com/api/webhooks/flutterwave` with your `FLUTTERWAVE_WEBHOOK_HASH`, retries on.
3. **Staff alerts**: Admin → Alerts → connect your staff Telegram group. Failed jobs, crashes and
   **backup problems** are reported there.
4. **Strategy research report** (once): `docker compose exec api npm run research`.
5. Fill in company details (Admin → Site settings) and have the legal pages reviewed.

## 7. Backups

The first backup runs when the stack starts, then every night at `BACKUP_TIME` (UTC).

```bash
docker compose logs backup                     # what happened
docker compose exec backup restore.sh --list   # backups on the server and in the bucket
docker compose exec backup restore.sh          # TEST restore of the newest backup (safe)
```

The test restore copies the newest backup into a separate test database, prints the number of
documents per collection, then deletes the test copy. Your live data isn't touched. **Do this once a
month**: a backup you haven't restored isn't proven.

The API checks backups every hour and alerts the staff Telegram chat if the last one failed, is more
than 26 hours old, or wasn't uploaded to the bucket.

### Restoring the live database

Only after data loss or a bad mistake. This replaces the current data with the backup.

```bash
docker compose stop api
docker compose exec -it backup restore.sh --into-live                 # newest backup
docker compose exec -it backup restore.sh --into-live --file <name>   # a specific one (see --list)
docker compose start api
```

### Moving to a new server (disaster recovery)

1. Steps 1–4 on the new server, with the **same** `.env` (same passphrase and bucket).
2. `docker compose up -d mongo backup` (database and backup tool only).
3. `docker compose exec -it backup restore.sh --into-live`.
4. `docker compose up -d --build` and point DNS at the new server.

## 8. Updating

```bash
cd /opt/prediction && git pull
cd prediction-web/deploy && docker compose up -d --build
```

To roll back, `git checkout <previous-commit>` and run the same `docker compose up -d --build`.
Database data and backups live in Docker volumes and survive rebuilds.

## Notes

- **One API container on purpose:** it runs the scheduled jobs and the Telegram bot. If you ever run
  more than one, Redis (already in the stack) keeps the jobs from running twice.
- **Images** are hosted by Cloudinary and aren't part of these backups.
- **Research data** (`research_cache` volume) is downloaded again if lost, so it isn't backed up.
- **Logs** are capped at 50 MB per service.
- **Security updates:** `unattended-upgrades` (installed in step 3) patches the server; rebuild the
  containers monthly (`docker compose build --pull && docker compose up -d`) to pick up image fixes.
