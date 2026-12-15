# Contributing to ClearPort AI (Team & CI/CD Guide)

Welcome to the **ClearPort AI** (`NSU_CogNiX`) engineering repository.  
Follow this guide step by step so every commit passes CI cleanly and never breaks the live production deployment.

---

## 1. Golden Rules (Read First)

1. **NEVER commit or push directly to `master` or `staging`.**
   - `master` automatically deploys to **live production** (Render + Vercel).
   - `staging` is for pre-production QA.
   - All daily work **must** happen on a `feature/*` or `fix/*` branch created from **`dev`**, merged via Pull Request.
2. **NEVER commit `.env` files, database passwords, or API keys** (Groq, Supabase, AWS, Google OAuth).
   - Always keep secrets in local `.env` (which is git-ignored) or in the Render / Vercel / GitHub Secrets dashboards.
3. **NEVER commit `node_modules/`, `.next/`, `dist/`, `.venv/`, or `__pycache__/`.**
4. **All PRs require Team Lead (`@SBRz-0ne77`) approval** (enforced via `.github/CODEOWNERS`) and **green GitHub Actions CI checks**.

---

## 2. Branching & Release Flow

```text
feature/<your-name> or fix/<your-bug>
        │
        ▼  (Pull Request + CI green + Team Lead review)
       dev          ← Active team integration branch
        │
        ▼  (Pull Request + QA verification)
     staging        ← Pre-production release branch
        │
        ▼  (Team Lead merges PR)
     master         ← Live Production (Auto-deploys to Render + Vercel)
```

---

## 3. First-Time Local Setup

### Prerequisites
- **Node.js 22+** and **npm 10+**
- **Git**
- *(Optional for local DB/Redis)* **Docker Desktop**
- *(Optional for AI service)* **Python 3.12**

### Clone & Install
```bash
git clone https://github.com/SBRz-0ne77/ClearportAI.git
cd ClearportAI
git checkout dev
git pull origin dev

# Install all workspace dependencies from the repo root
npm ci

# Build shared contracts and generate Prisma client
npm run build --workspace=@clearport/contracts
npx --workspace=@clearport/api prisma generate
```

### Local Environment Variables (Never Commit)
1. Copy `backend/api/.env.example` → `backend/api/.env`.
2. Ask the Team Lead (`@SBRz-0ne77`) for dev test credentials if you need a shared DB/LLM key, or run without `DATABASE_URL` for fast in-memory API unit testing.

---

## 4. Daily Workflow (Step by Step)

### Step 1: Sync `dev` and create your branch
```bash
git checkout dev
git pull origin dev
git checkout -b fix/short-description    # or: git checkout -b feature/short-description
```
*Examples:* `fix/audit-pdf-timeout`, `feature/mongla-port-chart`, `fix/login-validation`

### Step 2: Make your changes in the right folder
- **Frontend UI (`Next.js 15`):** `frontend/apps/web/src/...`
- **Backend API / Prisma / Worker (`Express 5`):** `backend/api/src/...`
- **Shared Zod Schemas & DTOs:** `frontend/packages/contracts/src/index.ts`
  > ⚠️ If you edit `frontend/packages/contracts`, always run `npm run build --workspace=@clearport/contracts` before testing `api` or `web`.
- **Python AI / OCR / RAG Service:** `chatbot/services/ai/app/...`

### Step 3: Run Local Checks Before Pushing (Mandatory)
Run these from the **repo root** (`ClearportAI/`):
```bash
# 1. Build shared contracts (required if contracts changed)
npm run build --workspace=@clearport/contracts

# 2. Typecheck all TypeScript workspaces
npm run typecheck

# 3. Run all API & Frontend tests
npm test

# 4. Verify production build succeeds
npm run build
```
If you edited Python files in `chatbot/services/ai`:
```bash
cd chatbot/services/ai
ruff check app tests
pytest -q
```

### Step 4: Commit & Push Your Branch
Double-check you are NOT on `master` or `staging`, and that no `.env` or secret is staged:
```bash
git branch            # Confirm you are on fix/... or feature/...
git status            # Confirm only intended source files are modified
git add <your-files>
git commit -m "fix(web): clear, short summary of what changed"
git push -u origin fix/short-description
```

### Step 5: Open a Pull Request on GitHub
1. Go to **https://github.com/SBRz-0ne77/ClearportAI/pulls** → **New pull request**.
2. Set **base:** `dev` ← **compare:** `fix/short-description`.
3. Fill out the PR template checklist (`.github/PULL_REQUEST_TEMPLATE.md`).
4. Wait for all 3 **GitHub Actions CI** checks to turn green:
   - `Node.js Typecheck, Build & Tests`
   - `Python AI Service Lint & Pytest`
   - `Validate Docker Compose Config`
5. Request review from **`@SBRz-0ne77`** (Team Lead).

---

## 5. What Happens Automatically in CI/CD

- **On every Pull Request / Push to `dev`, `staging`, `master`:**  
  `.github/workflows/ci.yml` installs dependencies, builds `@clearport/contracts`, generates Prisma Client, runs `npm run typecheck`, `npm test`, `npm run build`, Python `ruff` + `pytest`, and validates `docker-compose.yml`.
- **On merge to `master`:**  
  - **Render** automatically rebuilds and deploys `backend/api` (`clearport-api`).
  - **Vercel** automatically rebuilds and deploys `frontend/apps/web`.

---

## 6. Common Mistakes & How to Fix Them

| Mistake | Fix |
|---|---|
| `Cannot find module '@clearport/contracts'` | Run `npm run build --workspace=@clearport/contracts` from the repo root. |
| `Cannot find module '@prisma/client'` | Run `npx --workspace=@clearport/api prisma generate`. |
| Accidentally committed on `dev` or `master` before pushing | Do **not** force-push. Run `git checkout -b fix/my-work` to save your commits to a branch, then `git checkout dev && git reset --hard origin/dev`. |
| Merge conflict in your PR against `dev` | Run `git checkout dev && git pull origin dev && git checkout <your-branch> && git merge dev`, resolve conflicts, re-run `npm run typecheck && npm test`, and push. |
| `git push` TLS certificate error on Windows | Run `git config http.sslBackend openssl` inside the repo and push again. |
