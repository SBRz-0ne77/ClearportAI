# ClearPort AI — Free-Tier Beta Deployment Guide (Live Judge Link)

> **Target Stack (100% Free Tier):**
> - **Database:** Neon Managed PostgreSQL + `pgvector`
> - **Storage:** Amazon S3 (5 GB Free Tier)
> - **Backend + Reverse Proxy:** AWS EC2 Free Tier (`t2.micro` / `t3.micro`, Ubuntu 24.04) + **Caddy** (automatic HTTPS)
> - **Frontend:** Cloudflare Workers + OpenNext (or Next.js on EC2 behind Cloudflare DNS/Proxy)
> - **Background Audits:** In-process async Prisma processor (zero Redis cost on Free Tier; upgradeable to AWS SQS / Redis anytime)
> - **AI Engine:** GroqCloud (`qwen/qwen3.8-27b`)

---

## Step 1 — Neon Managed PostgreSQL (3 mins)

1. Go to **https://neon.tech** → Sign in → **Create Project** (`clearport-ai`, region `ap-southeast-1` Singapore).
2. Copy the **Pooled Connection String** (`DATABASE_URL`, ends with `?sslmode=require`).
3. From your local machine (or EC2), run migrations, apply RLS, and seed:
   ```bash
   cd backend/api
   export DATABASE_URL="postgresql://neondb_owner:...@ep-...aws.neon.tech/neondb?sslmode=require"
   export SEED_DEMO_DATA="true"

   npx prisma migrate deploy
   psql "$DATABASE_URL" -f prisma/rls.sql
   npm run prisma:seed
   ```
   *(Neon has `pgvector` and `pgcrypto` pre-installed, so `prisma migrate deploy` enables both automatically.)*

---

## Step 2 — Amazon S3 Bucket (2 mins)

1. Open **AWS Console → S3 → Create bucket**:
   - Bucket name: `clearport-trade-documents-<unique-suffix>`
   - Region: `ap-southeast-1` (Singapore)
   - Keep **Block all public access** enabled.
2. In **Permissions → Cross-origin resource sharing (CORS)**, paste:
   ```json
   [
     {
       "AllowedHeaders": ["*"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedOrigins": ["https://YOUR_DOMAIN.com"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3000
     }
   ]
   ```
3. Create an IAM user (or EC2 Instance Role) with `s3:PutObject`, `s3:GetObject`, `s3:HeadObject` on that bucket.

---

## Step 3 — AWS EC2 Free Tier + Reverse Proxy (10 mins)

1. Launch **EC2 Instance**:
   - AMI: **Ubuntu Server 24.04 LTS**
   - Instance type: `t2.micro` or `t3.micro` (Free Tier)
   - Security Group inbound rules: `22` (SSH), `80` (HTTP), `443` (HTTPS).
2. SSH into EC2 and install Node 22 + PM2 + Caddy:
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt-get install -y nodejs git caddy
   sudo npm install -g pm2
   ```
3. Clone your repo & build:
   ```bash
   git clone https://github.com/SBRz-0ne77/ClearportAI.git
   cd ClearportAI
   npm ci
   npm run build --workspace=@clearport/contracts
   npx --workspace=@clearport/api prisma generate
   npm run build --workspace=@clearport/api
   npm run build --workspace=@clearport/web
   ```
4. Create `backend/api/.env` on EC2 (never commit to GitHub):
   ```env
   NODE_ENV=production
   PORT=4000
   COOKIE_SECURE=true
   DATABASE_URL=postgresql://...neon.tech/neondb?sslmode=require
   CORS_ORIGIN=https://YOUR_DOMAIN.com
   WEB_APP_URL=https://YOUR_DOMAIN.com
   LOCAL_LLM_URL=https://api.groq.com/openai/v1
   LOCAL_LLM_MODEL=qwen/qwen3.8-27b
   LOCAL_LLM_API_KEY=YOUR_NEW_GROQ_KEY
   S3_BUCKET=clearport-trade-documents-...
   S3_REGION=ap-southeast-1
   ```
   *(Notice `REDIS_URL` is omitted — the API automatically runs real PostgreSQL + Groq audits asynchronously in-process via `audit.processor.ts`!)*
5. Start both API and Web with PM2:
   ```bash
   cd ~/ClearportAI/backend/api
   pm2 start dist/server.js --name clearport-api --env-file .env

   cd ~/ClearportAI/frontend/apps/web
   API_INTERNAL_ORIGIN=http://127.0.0.1:4000 pm2 start npm --name clearport-web -- start
   pm2 save
   pm2 startup
   ```
6. Configure **Caddy Reverse Proxy** (`/etc/caddy/Caddyfile`):
   ```caddyfile
   YOUR_DOMAIN.com {
       handle /api/* {
           reverse_proxy 127.0.0.1:4000
       }
       handle {
           reverse_proxy 127.0.0.1:3000
       }
   }
   ```
   ```bash
   sudo systemctl reload caddy
   ```

---

## Step 4 — Cloudflare DNS & SSL (5 mins)

1. In **Cloudflare Dashboard → DNS → Records**:
   - Add an **A record**: `Name: @` (or `app`), `IPv4: <YOUR_EC2_PUBLIC_IP>`, **Proxy status: Proxied (orange cloud)**.
2. In **SSL/TLS → Overview**:
   - Set encryption mode to **Full (strict)** (Caddy automatically issues a Let's Encrypt cert on EC2).
3. *(Optional Frontend Split — Cloudflare Workers + OpenNext):*
   If you prefer hosting `frontend/apps/web` on Cloudflare Workers instead of EC2 PM2:
   - Point `api.YOUR_DOMAIN.com` → EC2 (Caddy → `127.0.0.1:4000`).
   - Deploy `frontend/apps/web` via `@opennextjs/cloudflare` with `API_INTERNAL_ORIGIN=https://api.YOUR_DOMAIN.com`.

---

## Step 5 — Live Judge Smoke Check

1. Open `https://YOUR_DOMAIN.com/api/v1/health` → confirm `database: "ok"`.
2. Open `https://YOUR_DOMAIN.com` → Sign in (`rahim@meghnaapparels.com` / `ClearPort2026!`) or register a fresh workspace.
3. Upload a PDF on `/audit/new` → click **Run AI audit** → confirm Groq `qwen/qwen3.8-27b` completes the audit and persists results to Neon PostgreSQL.
4. Open **ClearPort AI** (`⌘K`) → confirm live streaming responses.
