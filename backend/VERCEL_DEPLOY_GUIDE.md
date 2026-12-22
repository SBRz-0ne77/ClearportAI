# ClearPort AI — Backend Deployment on Vercel (Free Hobby Plan)

This guide deploys the Express.js 5 API (`backend/api`) as a **Vercel Serverless API** (2 GB RAM, never sleeps, 1M requests/month free), connected to your existing **Supabase** PostgreSQL + Storage and **Groq** LLM with automatic model fallback.

---

## Step 1: Create a Second Project in Vercel for the Backend

1. Open https://vercel.com/new and click **Import** on `SBRz-0ne77/ClearportAI`.
2. Set the project configuration:
   - **Project Name:** `clearport-api`
   - **Framework Preset:** `Other`
   - **Root Directory:** click **Edit** → select `backend/api`
   - **Build & Output Settings:** leave defaults (`backend/api/vercel.json` handles install, Prisma generate, build, and rewrites automatically)

---

## Step 2: Add Environment Variables

Expand **Environment Variables** and add all of the following:

| Name | Value |
| :--- | :--- |
| `NODE_ENV` | `production` |
| `CORS_ORIGIN` | `https://clearport-ai.vercel.app` |
| `WEB_APP_URL` | `https://clearport-ai.vercel.app` |
| `COOKIE_SECURE` | `true` |
| `DATABASE_URL` | `postgresql://postgres.avykewdvxwffixwlebqh:<YOUR_DB_PASSWORD>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=require` |
| `LOCAL_LLM_URL` | `https://api.groq.com/openai/v1` |
| `LOCAL_LLM_API_KEY` | `<YOUR_GROQ_API_KEY>` |
| `LOCAL_LLM_MODEL` | `qwen/qwen3.8-27b` |
| `LOCAL_LLM_FALLBACK_MODELS` | `llama-3.3-70b-versatile,llama-3.1-8b-instant` |
| `S3_ENDPOINT` | `https://avykewdvxwffixwlebqh.supabase.co/storage/v1/s3` |
| `S3_REGION` | `eu-west-1` |
| `S3_BUCKET` | `clearport-trade-documents` |
| `S3_FORCE_PATH_STYLE` | `true` |
| `AWS_ACCESS_KEY_ID` | `<YOUR_SUPABASE_S3_ACCESS_KEY_ID>` |
| `AWS_SECRET_ACCESS_KEY` | `<YOUR_SUPABASE_S3_SECRET_ACCESS_KEY>` |

Click **Deploy**.

---

## Step 3: Verify the Backend Health Endpoint

Once deployed, open your new Vercel backend URL with `/api/v1/health`:

```text
https://<your-backend-project>.vercel.app/api/v1/health
```

You should see `"status": "ok"` and `"database": "ok"`.

---

## Step 4: Connect Your Frontend (`clearport-ai`) to the New Vercel Backend

1. Open your **frontend** Vercel project (`clearport-ai`) → **Settings** → **Environment Variables**.
2. Edit `API_INTERNAL_ORIGIN` to your new backend URL (no trailing slash):
   ```text
   https://<your-backend-project>.vercel.app
   ```
3. Go to **Deployments** → click **⋯** on the latest deployment → **Redeploy**.

---

## Notes
- **Supabase stays unchanged:** All database tables, RLS policies, users, shipments, and uploaded PDFs remain on Supabase.
- **Upload size limit:** Vercel Hobby caps single HTTP request bodies at **4.5 MB** (sufficient for standard trade PDFs).
- **Serverless inline audits:** When running on Vercel (`VERCEL=1`), L/C audits execute inline before returning the HTTP response so the function is never frozen mid-audit.
