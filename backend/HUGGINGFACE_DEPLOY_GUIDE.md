# ClearPort AI — Hugging Face Spaces Backend Deployment Guide (16 GB RAM Free Tier)

> **Architecture:**
> - **Frontend:** Vercel (`https://clearport-ai.vercel.app`)
> - **Backend API:** Hugging Face Docker Space (**2 vCPU · 16 GB RAM · Free**, port `7860`, 48h sleep)
> - **Database & Storage:** Supabase (`ClearportAI` · `avykewdvxwffixwlebqh`)
> - **AI Inference:** GroqCloud with automatic fallback (`qwen/qwen3.8-27b` → `llama-3.3-70b-versatile` → `llama-3.1-8b-instant`)

---

## Step 1 — Create the Hugging Face Docker Space (2 mins)

1. Go to **https://huggingface.co/new-space**
2. Fill in:
   - **Space name:** `clearport-api`
   - **License:** `other` (or keep private if testing; note **Public** is required for Vercel rewrites without an HF auth header — all Secrets remain encrypted & hidden)
   - **Select the Space SDK:** **Docker** → choose **Blank**
   - **Space hardware:** **CPU basic · 2 vCPU · 16 GB · FREE**
3. Click **Create Space**.

---

## Step 2 — Add Environment Secrets & Variables in HF Space

Open your new Space → **Settings** tab → scroll to **Variables and secrets**:

### Add as **Secrets** (encrypted, never visible publicly):
- `DATABASE_URL` = `postgresql://postgres.avykewdvxwffixwlebqh:<YOUR_SUPABASE_DB_PASSWORD>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=require`
- `LOCAL_LLM_API_KEY` = *(your Groq API key)*
- `AWS_ACCESS_KEY_ID` = *(from Supabase Storage S3 Access Keys, or `unused`)*
- `AWS_SECRET_ACCESS_KEY` = *(from Supabase Storage S3 Access Keys, or `unused`)*

### Add as **Variables**:
- `NODE_ENV` = `production`
- `PORT` = `7860`
- `COOKIE_SECURE` = `true`
- `CORS_ORIGIN` = `https://clearport-ai.vercel.app`
- `WEB_APP_URL` = `https://clearport-ai.vercel.app`
- `LOCAL_LLM_URL` = `https://api.groq.com/openai/v1`
- `LOCAL_LLM_MODEL` = `qwen/qwen3.8-27b`
- `LOCAL_LLM_FALLBACK_MODELS` = `llama-3.3-70b-versatile,llama-3.1-8b-instant`
- `S3_BUCKET` = `clearport-trade-documents`
- `S3_REGION` = `eu-west-1`
- `S3_ENDPOINT` = `https://avykewdvxwffixwlebqh.supabase.co/storage/v1/s3`

---

## Step 3 — Push Your Code to the Hugging Face Space (2 mins)

1. Generate a Hugging Face **Write** token at **https://huggingface.co/settings/tokens**.
2. Push your repo to the Space (replace `<HF_USER>` with your Hugging Face username):
   ```powershell
   cd c:\Users\user\clearportAI
   git remote add hf https://huggingface.co/spaces/<HF_USER>/clearport-api
   git push hf master:main --force
   ```
   *(Hugging Face automatically detects the root `Dockerfile`, builds the container on port `7860`, and starts Express!)*
3. Wait ~2–3 minutes until the Space status turns green **Running**.
4. Verify your live HF backend URL:
   ```text
   https://<HF_USER>-clearport-api.hf.space/api/v1/health
   ```
   You should see: `{"success":true,"data":{"status":"ok","runtime":{"database":"ok","aiService":"llm (qwen/qwen3.8-27b)"}}}`

---

## Step 4 — Switch Vercel to Point to Hugging Face (1 min)

1. Go to **Vercel → `clearport-ai` → Settings → Environment Variables**.
2. Edit **`API_INTERNAL_ORIGIN`**:
   - Change from `https://clearport-api-05po.onrender.com`
   - To: **`https://<HF_USER>-clearport-api.hf.space`** *(no trailing `/`)*
3. Go to **Deployments** → click `...` → **Redeploy**.

Now `https://clearport-ai.vercel.app` runs on **16 GB RAM** with **48-hour sleep** and automatic Groq model fallback (`qwen/qwen3.8-27b` → `llama-3.3-70b-versatile` → `llama-3.1-8b-instant`)!
