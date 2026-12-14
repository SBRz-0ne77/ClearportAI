# ClearPort AI

**Catch the paperwork error before the cargo ships.**

ClearPort AI is an AI-assisted trade compliance and maritime logistics platform built for Bangladeshi exporters, importers, and C&F agents (garments, textiles, leather, and pharmaceuticals). It audits export-import document packets against SWIFT MT700 Letters of Credit (**UCP 600**) and Bangladesh **NBR 8-digit HS codes**, forecasts **Chattogram / Mongla / Dhaka Airport** port congestion and demurrage probability, compares cost-saving interventions, and embeds an always-on **ClearPort AI** assistant on every page.

---

## Core Capabilities

1. **L/C Document Auditing (UCP 600 & MT700)**
   - Upload 5-document shipment packets (`SWIFT MT700 Letter of Credit`, `Commercial Invoice`, `Packing List`, `Bill of Lading`, `Certificate of Origin`) via validated presigned S3 upload flows and BullMQ background jobs.
   - Side-by-side **L/C Field 45A vs. Commercial Invoice** diff highlights, severity-tagged UCP 600 discrepancies (Articles 14, 18, 20, 28), NBR 8-digit HS tariff ruling checks, one-click corrected draft generation, and **Human-in-the-Loop (HITL)** approval logged to the organization audit trail.
2. **Port Delay & Demurrage Forecasting**
   - Live modeling of vessel ETA, Chattogram yard TEU congestion (~49,000 TEU capacity), 4-day free container storage, and L/C latest shipment dates.
   - Outputs demurrage probability, risk tier, chronological milestone timeline, and multi-port historical turnaround charts (`Chattogram`, `Mongla`, `Dhaka Airport`).
3. **Logistics & L/C Cost Optimizer**
   - Compares expedited covered-van drayage to Chattogram ICD, L/C amendment fees + storage risk, Mongla re-routing, and shipment consolidation with visual cost bars and a printable decision summary for the Head of Supply Chain.
4. **Always-On ClearPort AI Assistant (All Pages)**
   - Single floating bottom-right **ClearPort AI** pill (`⌘K` / `Ctrl+K`) persistent across 100% of routes.
   - Hosts all 4 specialized trade agents inside one expandable drawer (`L/C Auditor`, `HS Tariff Classifier`, `Port Delay Forecaster`, `Cost Optimizer`), automatically tracks route/shipment context, and streams responses directly from **Express.js 5 `POST /api/v1/ai/chat`**.
5. **Persistent Collapsible Left-Side Dashboard Sidebar**
   - Always docked on the left across `/` and every operational page (visible by default, clickable **Hide Dashboard** / **Show Dashboard** toggle) with direct access to **Dashboard**, **Document Audit**, **Port Forecast**, **Optimizer**, and **Shipments**.

---

## System Architecture

ClearPort AI follows a **Hybrid Modular Monolith + Internal AI Service** architecture where the **Next.js App Router frontend talks exclusively to the Express.js 5 Unified API Gateway (`/api/v1/*`)** over HTTPS REST/JSON — never directly to Python/FastAPI.

```mermaid
flowchart LR
  User["User (Exporter / Importer / C&F Agent)"] --> Web["Next.js App Router (apps/web)"]
  Web -->|"HTTPS REST + HTTP-only Cookie + CSRF"| API["Express.js 5 Unified API Gateway (apps/api)"]
  API -->|"Prisma ORM + PostgreSQL RLS"| PG["PostgreSQL + pgvector"]
  API -->|"Presigned URLs"| S3["Amazon S3 / Object Storage"]
  API -->|"Async Jobs"| Bull["Redis + BullMQ Workers"]
  API -.->|"Internal Authenticated HTTP (Sec. 8)"| PyAI["Internal Python AI / ML / OCR Service"]
  Bull -.->|"Internal Authenticated HTTP (Sec. 8)"| PyAI
```

Full architecture diagrams and engineering specs are included in this repository:
- [Complete Technology Stack & Engineering Standards](docs/CLEARPORT_AI_TECH_STACK_AND_STANDARDS.md)
- [Frontend UI/UX & Express.js 5 API Implementation Plan](docs/IMPLEMENTATION_PLAN.md)
- [Architecture Diagrams](docs/architecture/)
  - `high_level_complete_architecture.webp`
  - `frontend_architecture.webp`
  - `unified_api_gateway_and_core_backend.webp`
  - `auth_and_secuirity_architecture.webp`
  - `database_architecture.webp`
  - `doc_processing_and_RAG_architecture.webp`
  - `RAG_query_flow.webp`
  - `message_queues_and_background_worker_architecture.webp`
  - `external_integrations_and_international_business_modules.webp`
  - `AI_model_infrastructure-_replacable.webp`

---

## Technology Stack

### Frontend (`apps/web`)
- **Framework:** Next.js 15 (App Router), React 19, TypeScript (`strict: true`)
- **UI & Design System:** Tailwind CSS v4 (Maritime Control Room OKLCH light + dark tokens), shadcn/ui primitives, Lucide React, `Space Grotesk` / `IBM Plex Sans` / `IBM Plex Mono` (`next/font/google`)
- **Forms, Validation & State:** React Hook Form, Zod (`@clearport/contracts`), Zustand (`useSidebarStore`, `useSessionStore`, `useAssistantStore`)
- **HTTP & Visualization:** Centralized **Native Fetch API** client (`src/lib/api-client.ts` with HTTP-only cookie credentials, CSRF tokens, correlation IDs, and streaming `ReadableStream`), Recharts, `date-fns`
- **Strict Policy:** Zero TanStack libraries (`Query`, `Table`, `Router`, `Start`)

### Core Backend & Unified API Gateway (`apps/api`)
- **Runtime & Framework:** Node.js 22+, **Express.js 5**, TypeScript (`strict: true`)
- **Architecture:** Modular Monolith (`/api/v1/*`), domain-oriented modules, explicit repository/adapter boundaries, unified `{ success, data, error, meta }` JSON response envelopes
- **Security & Auth:** Argon2id password hashing, HTTP-only session cookies, CSRF header protection (`X-CSRF-Token`), RBAC (`owner | admin | operator | viewer`), organization/resource tenant isolation, Helmet security headers, strict CORS allowlisting, `express-rate-limit` (global, auth, and AI buckets), Zod request validation
- **Data, Queues & Docs:** Prisma ORM schema (`PostgreSQL` + `pgvector` + Row-Level Security policies in `prisma/rls.sql`), Redis + BullMQ (`ioredis`), Pino + `pino-http` structured logging, OpenAPI 3.1 + Swagger UI (`/api/docs`)
- **Internal AI/ML Boundary (Section 8):** Express + BullMQ delegate specialized AI/ML/OCR workloads over private authenticated HTTP (`AI_SERVICE_URL`), with a deterministic local streaming adapter for standalone development.

### Shared Contracts (`packages/contracts`)
- Single source of truth for Zod schemas and TypeScript DTOs shared across `apps/web` and `apps/api`.

---

## Monorepo Structure

```text
.
├── apps/
│   ├── api/                         # Express.js 5 Unified API Gateway
│   │   ├── prisma/
│   │   │   ├── schema.prisma        # PostgreSQL + pgvector relational schema
│   │   │   └── rls.sql              # Row-Level Security tenant isolation policies
│   │   └── src/
│   │       ├── app.ts               # Express 5 app & middleware pipeline
│   │       ├── server.ts            # Server bootstrap & graceful shutdown
│   │       ├── config/              # Zod-validated environment configuration
│   │       ├── docs/                # OpenAPI 3.1 spec + Swagger UI
│   │       ├── integrations/        # Internal Section 8 AI service adapter
│   │       ├── lib/                 # Pino logger, HttpError, response envelope
│   │       ├── middleware/          # correlation, security, auth/CSRF/RBAC, validate, error-handler
│   │       ├── modules/             # identity, organizations, dashboard, shipments, documents, compliance, ports, finance, ai, audit
│   │       ├── queues/              # BullMQ + ioredis job queue & dev fallback worker
│   │       ├── repositories/        # Tenant-isolated repository store + seed dataset
│   │       └── __tests__/           # Vitest + Supertest integration test suite
│   └── web/                         # Next.js 15 App Router Frontend
│       └── src/
│           ├── app/
│           │   ├── layout.tsx       # Root fonts, AppSidebarShell, GlobalAIAssistant
│           │   ├── page.tsx         # Clean Landing Page (/)
│           │   ├── (auth)/          # /login, /register
│           │   └── (app)/           # /dashboard, /audit/new, /audit/[id], /forecast, /optimize, /shipments, /settings
│           ├── components/          # ui/, layout/, assistant/, landing/, shared/, __tests__/
│           ├── lib/                 # Centralized Native Fetch API client (api-client.ts)
│           ├── stores/              # Zustand stores (sidebar, session, assistant)
│           └── styles/globals.css   # Maritime Control Room OKLCH tokens (light + dark)
├── packages/
│   └── contracts/                   # Shared Zod schemas & TypeScript contracts
└── docs/                            # Engineering standards, implementation plan & architecture diagrams
```

---

## REST API Reference (`/api/v1`)

Interactive OpenAPI 3.1 documentation is served live at `http://127.0.0.1:4000/api/docs` (raw spec at `/api/docs/openapi.json`).

| Method | Endpoint | Auth / Guard | Description |
|---|---|---|---|
| `GET` | `/api/v1/health` | Public | Gateway liveness & backing runtime status |
| `POST` | `/api/v1/auth/register` | Public + Auth Rate Limit | Create Argon2id user + tenant org + HTTP-only session |
| `POST` | `/api/v1/auth/login` | Public + Auth Rate Limit | Verify credentials, issue HTTP-only cookie + CSRF token |
| `POST` | `/api/v1/auth/demo-login` | Public + Auth Rate Limit | One-click demo sign-in (`Meghna Apparels Ltd.`) |
| `POST` | `/api/v1/auth/logout` | Session + CSRF | Revoke session & clear cookie |
| `GET` | `/api/v1/auth/me` | Optional Session | Current session user, organization, role & CSRF token |
| `GET` | `/api/v1/organizations/current` | Session | Organization profile, RBAC members & quotas |
| `POST` | `/api/v1/organizations/members/invite` | `owner`/`admin` + CSRF | Invite team member with role |
| `GET` | `/api/v1/dashboard/summary` | Org-scoped | KPIs, active shipments, Chattogram turnaround & telemetry |
| `GET` | `/api/v1/shipments` | Org-scoped | Search & filter shipments (`q`, `port`, `risk`, `page`, `limit`) |
| `POST` | `/api/v1/shipments` | `operator`+ + CSRF | Create new shipment |
| `GET` | `/api/v1/shipments/:id` | Org-scoped | Resource-isolated shipment detail |
| `POST` | `/api/v1/documents/presign` | Org-scoped | Validate MIME/size & issue short-lived S3 presigned URL |
| `POST` | `/api/v1/documents/:id/complete` | Org-scoped | Mark upload complete for ingestion |
| `POST` | `/api/v1/audits` | Org-scoped | Enqueue async UCP 600 + NBR HS code document audit |
| `GET` | `/api/v1/audits/:id` | Org-scoped | Field 45A diff, discrepancies & HS code rulings |
| `GET` | `/api/v1/audits/:id/status` | Org-scoped | Poll BullMQ job pipeline progress |
| `POST` | `/api/v1/audits/:id/corrected-draft` | Org-scoped | Generate corrected Field 45A invoice wording |
| `POST` | `/api/v1/audits/:id/approve` | `operator`+ + CSRF | Human-in-the-loop approval (recorded in `AuditLog`) |
| `GET` | `/api/v1/ports/snapshots/latest` | Public / Org | Latest Chattogram yard TEU & free-time telemetry |
| `GET` | `/api/v1/ports/turnaround` | Public / Org | Multi-week Chattogram / Mongla / Dhaka turnaround data |
| `POST` | `/api/v1/ports/forecast` | Zod Validated | Demurrage probability & sorted milestone timeline |
| `POST` | `/api/v1/finance/optimize` | Zod Validated | Cost scenario comparison & Supply Chain decision summary |
| `GET` | `/api/v1/ai/agents` | Public / Org | Metadata & starter prompts for all 4 trade agents |
| `POST` | `/api/v1/ai/chat` | AI Rate Limit + Guardrails | Streaming ClearPort AI assistant endpoint |
| `GET` | `/api/v1/audit-logs` | `owner`/`admin` | Security & AI activity audit metadata |

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js 22+** and **npm 10+**
- Optional (for production persistence/workers/AI): PostgreSQL 16+ with `pgvector`, Redis 7+, Amazon S3 bucket, and internal Section 8 Python FastAPI AI service. *(When omitted, the Express API boots with tenant-isolated seeded dev adapters so you can run and test everything immediately.)*

### 1. Install Dependencies
```bash
npm install
npm run build --workspace=@clearport/contracts
```

### 2. Configure Environment (Optional)
Copy the example env files if connecting external PostgreSQL, Redis, S3, or Python AI services:
```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
```

### 3. Start Both Servers
```bash
npm run dev
```
- **Frontend (Next.js App Router):** http://127.0.0.1:3000
- **API Gateway (Express.js 5):** http://127.0.0.1:4000/api/v1/health
- **Swagger UI:** http://127.0.0.1:4000/api/docs

### Demo Credentials (Seeded Locally)
| Role | Organization | Email | Password |
|---|---|---|---|
| `owner` | Meghna Apparels Ltd. | `rahim@meghnaapparels.com` | `ClearPort2026!` |
| `viewer` | Meghna Apparels Ltd. | `nusrat@meghnaapparels.com` | `ViewerPass2026!` |
| `owner` | Delta Knitwear Ltd. *(tenant isolation test)* | `karim@deltaknitwear.com` | `ClearPort2026!` |

---

## Testing, Typechecking & Production Build

```bash
# Strict TypeScript check across contracts, Express API, and Next.js Web
npm run typecheck

# Run Vitest + Supertest (API) and Vitest + React Testing Library (Web)
npm test

# Full production build (contracts + Express API + Next.js static/dynamic routes)
npm run build
```

---

## Security & AI Guardrails

- **Authentication & Authorization:** Server-managed sessions in HTTP-only cookies, Argon2id password hashing, CSRF token checks on mutations, strict RBAC, organization scoping, and PostgreSQL Row-Level Security (`apps/api/prisma/rls.sql`).
- **AI Safety:** Uploaded documents and prompts are treated as untrusted input with delimiter sanitization, deterministic backend authorization runs before any retrieval, per-minute AI rate limiting is enforced at the Express gateway, raw sensitive document contents are excluded from audit metadata logs, and consequential actions require explicit **Human-in-the-Loop approval**.

---

## License

See [LICENSE](LICENSE) for license details.
