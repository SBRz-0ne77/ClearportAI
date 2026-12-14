# ClearPort AI — 24-Hour Production Backend & Database Implementation Guide

> **Purpose:** Step-by-step execution plan to take ClearPort AI from its current scaffolded state (in-memory Express gateway + completed Next.js frontend + completed Python FastAPI AI service) to a **fully operational, database-backed, S3/Redis/AI-integrated backend** ready for AWS deployment behind Cloudflare.

---

## 0. Current Codebase Audit (What Exists vs. What Is Missing)

### Already Built
1. **Frontend (`frontend/apps/web`)**: Next.js 15 App Router UI, Zustand stores, and centralized API client (`src/lib/api-client.ts`) talking exclusively to `/api/v1/*`.
2. **Python AI Service (`chatbot/services/ai`)**: FastAPI service (`app/main.py`) with:
   - `GET /health`
   - `POST /api/v1/documents/ingest`
   - `POST /api/v1/rag/query`
   - `POST /api/v1/audit/packet`
   - `POST /api/v1/agents/chat`
   - `POST /api/v1/tools/execute`
   - `POST /api/v1/evaluate/rag`
   - `GET /api/v1/audit/logs`
   - Internal auth (`app/security/internal_auth.py`) expecting headers: `X-Internal-Service-Token`, `X-User-Id`, `X-Organization-Id`, `X-User-Roles`, `X-Access-Labels`, `X-Correlation-ID`, `X-Service-Worker`.
3. **Express.js 5 API Gateway Scaffold (`frontend/apps/api`)**:
   - App setup, Helmet, CORS, rate limiting, Pino logging, correlation IDs, OpenAPI/Swagger (`/api/docs`), Zod validation, and all 10 route modules (`identity`, `organizations`, `dashboard`, `shipments`, `documents`, `compliance`, `ports`, `finance`, `ai`, `audit-logs`).
   - `prisma/schema.prisma` and `prisma/rls.sql`.
   - `src/queues/job-queue.ts` (BullMQ producer only).

### Critical Gaps to Complete (24-Hour Scope)
1. **Database Persistence**: `@prisma/client` is not yet installed or wired. All routes currently read/write to an in-memory `Map` store (`frontend/apps/api/src/repositories/store.ts`).
2. **PostgreSQL + pgvector + RLS**: Migrations and `prisma/rls.sql` have not been applied, and Prisma needs a transaction-scoped `set_config('app.current_org_id', ...)` helper.
3. **Real S3 Presigned Uploads**: `documents.routes.ts` currently returns a fake placeholder URL instead of signing with `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`.
4. **BullMQ Worker**: `job-queue.ts` enqueues jobs to Redis, but there is no `Worker` process consuming `clearport-document-audit` jobs (downloading from S3, calling Python AI `/api/v1/documents/ingest` and `/api/v1/audit/packet`, and persisting `DocumentAudit`, `AuditDiscrepancy`, and `HsClassification` rows).
5. **Express ↔ Python AI Service Contract Alignment**: `src/integrations/ai-service.adapter.ts` currently calls `POST /internal/v1/chat/stream` with `Authorization: Bearer ...`, which does not match `chatbot/services/ai/app/main.py` (`/api/v1/agents/chat` + `X-Internal-Service-Token` + `X-User-Id` + `X-Organization-Id`).
6. **AI Service Vector Store Persistence (Optional/Recommended)**: `chatbot/services/ai` currently uses `InMemoryScopedVectorStore`; wire it to PostgreSQL `pgvector` (`DocumentChunk`) or ensure ingestion runs reliably per environment.
7. **Deployment Packaging**: Dockerfiles, environment variable validation, health/readiness probes for AWS (ECS/EC2/RDS/ElastiCache/S3) + Cloudflare.

---

## Phase 1 — Backend Workspace & Database Foundation (Hours 0–4)

### Step 1.1: Decide Canonical Backend Location
- **Recommended for 24h speed:** Keep `frontend/apps/api` as the Express.js 5 gateway (since it already shares `@clearport/contracts` via the npm workspace in `frontend/package.json`), OR mirror/mount it cleanly if `backend/` is used for Docker Compose / deployment manifests.
- Avoid duplicating `packages/contracts` schemas across separate repos during the 24h sprint.

### Step 1.2: Provision Local & Staging PostgreSQL (with `pgvector`) + Redis
- Run PostgreSQL 16+ with `pgvector` and `pgcrypto` extensions enabled, plus Redis 7+.
- Configure `DATABASE_URL`, `DIRECT_URL` (if needed), and `REDIS_URL` in `frontend/apps/api/.env`.

### Step 1.3: Install Missing Backend Dependencies
In `frontend/apps/api`:
- `@prisma/client`
- `@aws-sdk/client-s3`
- `@aws-sdk/s3-request-presigner`

### Step 1.4: Generate Prisma Client, Run Migrations, & Apply RLS
1. Run `npx prisma generate` and `npx prisma migrate dev --name init` (or `migrate deploy` in prod).
2. Apply `frontend/apps/api/prisma/rls.sql` against PostgreSQL.
3. Verify `vector` and `pgcrypto` extensions and all 13 tables exist.
4. **Important RLS Note:** Create a `src/lib/prisma.ts` helper:
   - Expose `prisma` singleton.
   - Expose `withOrgContext<T>(organizationId: string, fn: (tx) => Promise<T>)` that executes `SELECT set_config('app.current_org_id', $1, true)` inside `prisma.$transaction(...)` so PostgreSQL Row-Level Security policies enforce tenant isolation on every org-scoped query.
   - Ensure `identity` (login/register/session lookup) and `PortSnapshot` / `HsTariffRule` (global reference tables) work outside org RLS.

### Step 1.5: Create Idempotent Seed Script (`prisma/seed.ts`)
Seed baseline production-ready reference data:
- `HsTariffRule` (Bangladesh NBR 8-digit HS codes, e.g., `6105.10.00`, `6109.10.00`, `4202.31.00`, etc.)
- `PortSnapshot` (Chattogram, Mongla, Dhaka Airport baseline metrics)
- Optional demo/starter Organization + Owner user (only when `SEED_DEMO_DATA=true`)

---

## Phase 2 — Replace In-Memory `store.ts` with Prisma Repositories (Hours 4–12)

Refactor each module in `frontend/apps/api/src/modules/*` from `store.ts` to Prisma-backed repositories while **preserving the exact `{ success, data, error, meta }` response envelopes and `@clearport/contracts` Zod schemas**:

1. **Identity & Sessions (`modules/identity/identity.routes.ts` + `middleware/auth.ts`)**
   - Register: hash password with `argon2`, create `User`, `Organization`, `OrganizationMembership` (`owner`), and `Session` (storing SHA-256 `tokenHash` + `csrfToken`).
   - Login: verify password via `argon2.verify`, issue HTTP-only session cookie + CSRF token.
   - Middleware: look up `Session` by `tokenHash` in PostgreSQL, validate `expiresAt`, attach `req.auth` (`userId`, `organizationId`, `role`).
   - Logout: delete `Session` row and clear cookie.
   - Enforce `X-CSRF-Token` validation on state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) when authenticated via cookie.

2. **Organizations (`modules/organizations/organizations.routes.ts`)**
   - Read/update org profile, list members, invite/update roles (`owner | admin | operator | viewer`) with RBAC checks.

3. **Shipments (`modules/shipments/shipments.routes.ts`)**
   - CRUD + pagination/filtering inside `withOrgContext(orgId, ...)`.
   - Enforce unique `(organizationId, shipmentReference)`.

4. **Documents & Real S3 Presigned Uploads (`modules/documents/documents.routes.ts`)**
   - Create `src/integrations/s3.adapter.ts` using `@aws-sdk/client-s3` and `getSignedUrl` (`PutObjectCommand` & `GetObjectCommand`).
   - `POST /api/v1/documents/presign`: create `TradeDocument` row (`extractionStatus: "pending"`), return real S3 `presignedPutUrl` (300s expiry).
   - `POST /api/v1/documents/:id/complete`: verify object exists in S3 (`HeadObjectCommand`), update `TradeDocument` status, and enqueue document ingestion job if applicable.

5. **Compliance & Audits (`modules/compliance/compliance.routes.ts`)**
   - `POST /api/v1/audits`: create `DocumentAudit` (`status: "queued"`) + `BackgroundJob` (`status: "queued"`), then call `jobQueue.enqueueAudit(...)`.
   - `GET /api/v1/audits/:id`: return audit, `discrepancies`, `hsClassifications`, and job progress.
   - `POST /api/v1/audits/:id/apply-draft` & `POST /api/v1/audits/:id/approve`: update `correctedDraftApplied`, `humanApproved`, `approvedAt`, and write an immutable `AuditLog` entry.

6. **Dashboard, Ports, Finance, Audit Logs**
   - `dashboard.routes.ts`: aggregate real counts, risk tiers, and fee savings from Prisma.
   - `ports.routes.ts`: query `PortSnapshot` + compute demurrage forecast from shipment ETA / L/C expiry / yard occupancy.
   - `finance.routes.ts`: compute cost-optimization scenarios from shipment value, demurrage risk, and port metrics.
   - `audit-logs.routes.ts`: query `AuditLog` scoped by `organizationId`.

---

## Phase 3 — BullMQ Worker & Python AI Service Integration (Hours 12–17)

### Step 3.1: Align Express ↔ Python AI Service Adapter (`src/integrations/ai-service.adapter.ts`)
Update `InternalAiServiceAdapter` to match `chatbot/services/ai/app/main.py` and `internal_auth.py`:
- Send required internal headers on every call:
  - `X-Internal-Service-Token: env.AI_SERVICE_TOKEN`
  - `X-User-Id: userId`
  - `X-Organization-Id: organizationId`
  - `X-User-Roles: role`
  - `X-Correlation-ID: requestId`
  - `X-Service-Worker: "true" | "false"`
- Map endpoints cleanly:
  - Chat (`POST /api/v1/ai/chat` in Express) → call `POST ${AI_SERVICE_URL}/api/v1/agents/chat` (and stream chunks back to the frontend `ReadableStream`, or add a true SSE/streaming endpoint in FastAPI if desired).
  - Document Ingestion → `POST ${AI_SERVICE_URL}/api/v1/documents/ingest` (multipart file upload).
  - Packet Audit → `POST ${AI_SERVICE_URL}/api/v1/audit/packet`.

### Step 3.2: Implement BullMQ Worker (`src/workers/audit.worker.ts`)
Create a standalone worker entrypoint (e.g. `npm run worker` / `src/workers/audit.worker.ts`) consuming `"clearport-document-audit"`:
1. Update `BackgroundJob` & `DocumentAudit` to `processing`.
2. Fetch shipment `TradeDocument` records; download files from S3 via `GetObjectCommand`.
3. Call Python AI `POST /api/v1/documents/ingest` for each document (OCR + chunking + metadata extraction) and update `TradeDocument.extractionStatus = "completed"`.
4. Call Python AI `POST /api/v1/audit/packet` with extracted texts & L/C Field 45A.
5. Persist `AuditDiscrepancy[]`, `HsClassification[]`, `correctedInvoiceDesc`, and mark `DocumentAudit` + `BackgroundJob` as `completed` (or `failed` with `errorMessage` on error).
6. Write an `AuditLog` record.

---

## Phase 4 — End-to-End Verification & Testing (Hours 17–21)

1. **Unit & Integration Tests**:
   - Update `frontend/apps/api/src/__tests__/api.test.ts` to test against a real test PostgreSQL database (or Dockerized Postgres + Redis).
   - Run `npm test` and `npm run typecheck` across `frontend/apps/api`, `frontend/apps/web`, and `frontend/packages/contracts`.
   - Run `pytest` in `chatbot/services/ai`.
2. **Full Local E2E Smoke Flow**:
   - Start PostgreSQL, Redis, Python AI service (`uvicorn app.main:app --port 8000`), Express API (`npm run dev`), BullMQ Worker (`npm run worker`), and Next.js (`npm run dev`).
   - Verify: Register → Login → Create Shipment → Presign & Upload 5 docs to S3 → Trigger Audit → Worker processes via Python AI → View Discrepancies & HS Codes → Apply Draft & HITL Approve → Ask ClearPort AI Assistant (`⌘K`) → Check Audit Logs.

---

## Phase 5 — AWS + GitHub + Cloudflare Production Readiness (Hours 21–24)

1. **Health & Readiness Endpoints**:
   - `GET /api/v1/health`: verify PostgreSQL (`SELECT 1`), Redis (`PING`), and Python AI (`/health`) connectivity.
2. **Dockerfiles & Compose**:
   - `frontend/apps/api/Dockerfile` (multi-stage Node 22 build, runs `prisma migrate deploy` + `node dist/server.js`, plus worker command `node dist/workers/audit.worker.js`).
   - `chatbot/services/ai/Dockerfile` (Python 3.12 + Tesseract/PaddleOCR/PyMuPDF deps + `uvicorn`).
   - `frontend/apps/web/Dockerfile` (Next.js standalone output).
3. **AWS Infrastructure Checklist**:
   - **RDS PostgreSQL** (with `pgvector` enabled, private subnet, TLS enforced).
   - **ElastiCache Redis** (private subnet, for BullMQ).
   - **S3 Bucket** (private, block public access, CORS configured for Next.js origin `PUT` presigned URLs).
   - **Compute (ECS Fargate or EC2)**: Run `web`, `api`, `worker`, and `ai-service` (private internal network; only `web` and `api` exposed behind ALB).
   - **Secrets Manager / SSM**: `DATABASE_URL`, `REDIS_URL`, `SESSION_SECRET`, `AI_SERVICE_TOKEN`, `S3_BUCKET`, `AWS_REGION`, LLM API keys.
4. **Cloudflare & CORS**:
   - Point DNS to AWS ALB, enable Cloudflare SSL/TLS (`Full (strict)`), WAF/rate limiting, and add the production domain to `CORS_ORIGIN` in `apps/api`.
5. **GitHub CI**:
   - Add `.github/workflows/ci.yml` running `typecheck`, `vitest`, and `pytest` on push/PR.
