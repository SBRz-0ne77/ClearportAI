# ClearPort AI — Frontend UI/UX & Express.js 5 API Gateway Plan

> [!IMPORTANT]
> This plan is **100% compliant with Sections 1–15** of [# CLEARPORT AI.txt](./CLEARPORT_AI_TECH_STACK_AND_STANDARDS.md), all system architecture diagrams, and the ClearPort AI visual design ([styles.css](../apps/web/src/styles/globals.css)). The **Next.js App Router frontend communicates exclusively with the Express.js 5 Unified API Gateway (`/api/v1/*`) — never directly with FastAPI**. Specialized AI, ML, OCR, and document processing (Section 8) remain strictly internal behind Express.js 5 and its BullMQ workers.

---

## 1. Context Alignment & Key Architectural Shifts

| Area | Prototype (`CrearPort AI/`) | Production Architecture (`# CLEARPORT AI.txt`) |
|---|---|---|
| **Frontend Framework** | Vite + TanStack Start / Router / Query | **Next.js (App Router)** + React + TypeScript strict (**zero TanStack libraries**) |
| **HTTP & Client State** | Direct `fetch` + TanStack Query | **Centralized Native Fetch API Client** + **Zustand** (minimal shared state) + **React Hook Form + Zod** |
| **Visual System** | Maritime Control Room (`Space Grotesk`, `IBM Plex Sans`, `IBM Plex Mono`, OKLCH tokens) | **Preserved verbatim** + full `.dark` OKLCH theme parity + responsive accessibility |
| **Backend & Gateway** | Single TanStack server route (`/api/agent`) | **Node.js + Express.js 5 + TypeScript** Modular Monolith (`/api/v1/*`) + OpenAPI 3.x / Swagger UI |
| **Auth & Security** | None (public demo) | **Better Auth** (HTTP-only session cookies + Argon2id + CSRF + RBAC + Org & Resource checks + PostgreSQL RLS) |
| **Data & Async Jobs** | Static `demo-data.ts` + `setTimeout` | **PostgreSQL + Prisma ORM + pgvector**, **S3** private presigned uploads, **Redis + BullMQ** background workers |
| **AI / ML / OCR Boundary (Sec. 8)** | Direct `@lovable.dev/ai-gateway` | **Frontend talks ONLY to Express `/api/v1/*`**. Express + BullMQ own auth, RBAC, queues, and streaming, and call the internal **Python FastAPI AI/ML/Document Service** (Sec. 8: LangGraph, PyMuPDF, PaddleOCR, sentence-transformers) over private authenticated HTTP (with a local dev mock adapter until Python service is attached) |

```mermaid
flowchart LR
  User["User (Importer / Exporter / C&F Agent)"] --> Next["Next.js App Router Frontend (RSC + Client UI)"]
  Next -->|"HTTPS REST + HTTP-only Cookie (Express API ONLY)"| Express["Express.js 5 Unified API Gateway (/api/v1)"]
  Express -->|"Prisma ORM + RLS"| PG["PostgreSQL + pgvector"]
  Express -->|"Presigned URLs"| S3["S3 Object Storage"]
  Express -->|"Enqueue Jobs"| Bull["Redis + BullMQ Node Workers"]
  Express -.->|"Internal Authenticated HTTP (Sec. 8)"| PyAI["Internal Python AI / ML / OCR Service (FastAPI)"]
  Bull -.->|"Internal Authenticated HTTP (Sec. 8)"| PyAI
```

---

## 2. Proposed Monorepo Workspace Structure

```text
clearport-ai/
├── apps/
│   ├── web/                          # Next.js App Router Frontend (TypeScript strict)
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── layout.tsx        # Root fonts, theme, SessionProvider, AppSidebarShell, GlobalAIAssistant
│   │   │   │   ├── page.tsx          # Clean Landing Page (Hero + Stats + How it works + Built for + Footer)
│   │   │   │   ├── (auth)/           # /login, /register
│   │   │   │   └── (app)/            # In-app top bar shell (shares persistent left AppSidebarShell)
│   │   │   │       ├── layout.tsx
│   │   │   │       ├── dashboard/page.tsx
│   │   │   │       ├── audit/new/page.tsx
│   │   │   │       ├── audit/[id]/page.tsx
│   │   │   │       ├── forecast/page.tsx
│   │   │   │       ├── optimize/page.tsx
│   │   │   │       ├── shipments/page.tsx
│   │   │   │       └── settings/page.tsx
│   │   │   ├── components/
│   │   │   │   ├── ui/               # shadcn/ui primitives (migrated from CrearPort AI/ui)
│   │   │   │   ├── layout/           # Update 2: AppSidebarShell (Show/Hide left sidebar), TopBar, PageHeader, ThemeToggle
│   │   │   │   ├── assistant/        # Update 1: GlobalAIAssistant, AssistantLauncher, ContextChip, StreamMessage
│   │   │   │   ├── landing/          # HeroSection, HowItWorks, BuiltFor
│   │   │   │   ├── dashboard/        # KpiGrid, ActiveShipmentsTable, TurnaroundChart
│   │   │   │   ├── audit/            # PacketDropzone, AuditProgressTracker, FieldDiffCard, HsCodeTable
│   │   │   │   ├── forecast/         # ForecastForm, DemurrageGauge, MilestoneTimeline, MultiPortChart
│   │   │   │   └── shared/           # RiskBadge, CitationBadge, HumanApprovalDialog
│   │   │   ├── stores/               # Zustand stores (assistant, sidebar, session)
│   │   │   ├── lib/                  # api-client.ts (Native Fetch), schemas/ (Zod), formatters (date-fns)
│   │   │   └── styles/globals.css    # Tailwind v4 + Maritime OKLCH tokens (light + dark)
│   └── api/                          # Express.js 5 Modular Monolith API Gateway
│       ├── prisma/
│       │   ├── schema.prisma         # Organizations, Users, Shipments, Documents, Audits, PortSnapshots, Rules
│       │   └── migrations/
│       ├── src/
│       │   ├── app.ts                # Express 5 app assembly + middleware pipeline
│       │   ├── server.ts             # Graceful shutdown, Pino logger, OpenTelemetry hook
│       │   ├── config/               # Zod-validated env config
│       │   ├── middleware/           # correlationId, security, rateLimit, auth, csrf, validate, authorize, errorHandler
│       │   ├── modules/
│       │   │   ├── identity/         # Auth, sessions, me
│       │   │   ├── organizations/    # Tenants, memberships, RBAC roles
│       │   │   ├── dashboard/        # Aggregated KPIs + public landing demo preview
│       │   │   ├── shipments/        # Shipments CRUD & status tracking
│       │   │   ├── documents/        # Presigned S3 uploads, metadata, BullMQ ingestion triggers
│       │   │   ├── compliance/       # L/C UCP 600 audits, discrepancies, NBR HS codes, draft corrections
│       │   │   ├── ports/            # Chattogram / Mongla / Dhaka snapshots & demurrage forecast
│       │   │   ├── finance/          # Cost Optimizer scenarios & L/C amendment guidance
│       │   │   ├── knowledge/        # Authorized internal retrieval API (pgvector + FTS)
│       │   │   ├── ai/               # Streaming AI assistant gateway + guardrails + quotas
│       │   │   ├── notifications/    # Alerts & risk notifications
│       │   │   └── audit/            # Security & AI audit trail logs
│       │   ├── queues/               # BullMQ producers & Node.js background workers
│       │   ├── integrations/         # S3 client + internal AI/ML adapter (Sec. 8 Python service or local dev fallback)
│       │   └── docs/                 # OpenAPI 3.1 generator + Swagger UI mount
└── packages/
    └── contracts/                    # Shared TypeScript types & Zod schemas between Web and API
```

---

## 3. Frontend UI/UX Plan (ClearPort AI Design System + Updates 1 & 2)

### 3.1 Design System Preservation & Upgrade
We preserve the **Maritime Control Room** aesthetic from [styles.css](../apps/web/src/styles/globals.css):
- **Colors (OKLCH)**:
  - Warm paper workspace (`--background: oklch(0.975 0.008 85)`), pure paper cards (`--card: oklch(0.995 0.004 85)`).
  - Deep maritime navy ink (`--ink: oklch(0.19 0.045 250)`, `--sidebar`, `--gradient-ink`, `.grid-lines`).
  - Signal orange (`--accent: oklch(0.7 0.18 50)`, `--shadow-signal`) for primary CTAs, active assistant focus, and high-priority controls.
  - Maritime teal (`--success: oklch(0.62 0.11 180)`) for cleared shipments/documents; amber (`--warning: oklch(0.78 0.15 80)`) for medium risk; alert red (`--destructive: oklch(0.6 0.22 27)`) for high risk/discrepancies.
  - **Addition**: Complete `.dark` OKLCH token set so users can toggle Light/Dark control-room mode seamlessly.
- **Typography (`next/font/google`)**:
  - `Space Grotesk` (`--font-display`, tight `-0.02em` headings)
  - `IBM Plex Sans` (`--font-sans`, body and tables)
  - `IBM Plex Mono` (`--font-mono`, shipment IDs, SWIFT MT700 fields, 8-digit HS codes, KPIs, telemetry strip)
- **Server vs. Client Component Strategy**:
  - Default every route `page.tsx` and layout shell to **React Server Components** where appropriate (metadata, static sections, initial SSR data fetch).
  - Isolate interactive islands (`"use client"`) for Recharts visualizations, RHF+Zod forms, drag-and-drop upload, the **All-Time ClearPort AI Assistant**, and the persistent **Left-Side Dashboard Sidebar** Show/Hide toggle.

---

### 3.2 Update 1 — All-Time AI Assistant Across All Pages

The AI Assistant is promoted from an isolated `/agents` page into a **first-class, persistent co-pilot available on every route** (including `/`, `/dashboard`, `/audit/new`, `/audit/[id]`, `/forecast`, `/optimize`, `/shipments`, and `/settings`).

#### UX Architecture & Interaction Model
1. **Global Root Mount (`app/layout.tsx`)**:
   - `<GlobalAIAssistant />` lives at the root layout so conversation state and streaming responses persist uninterrupted as users navigate across pages.
2. **Single Clean Entry Point (No Clutter)**:
   - **Floating Maritime Launcher Only (Bottom-Right)**: Compact deep-navy + signal-orange pill (`ClearPort AI` + live status dot + `⌘K` / `Ctrl+K` shortcut), always visible across every page.
   - **No Extra AI Buttons in Header/Hero/Dashboard**: Keep the Landing Page navbar, hero CTA row, and Dashboard/Shipments headers & tables uncluttered — the persistent floating **ClearPort AI** pill is the sole always-on launcher everywhere.
   - **Existing Domain Actions**: Only the original domain-specific action buttons (`Ask L/C Auditor` on Audit Results, `Ask Cost Optimizer` on Optimizer) open the persistent ClearPort AI drawer inline with shipment context pre-attached.
3. **Display Modes (Responsive & Non-Blocking)**:
   - **Floating Popover / Slide-Over Drawer (Default)**: `430px` wide right-anchored maritime panel so users can keep reading L/C diffs, shipment rows, or Recharts timelines while asking questions.
   - **Expanded / Full-Height Mode**: One-click expand button widens and stretches the panel full-height (`560px`) for deep multi-turn compliance reviews — **no separate `AI Agents` sidebar route needed** because **ClearPort AI** is always available on every single page.
4. **Route & Entity Context Awareness (Zustand `useAssistantStore`)**:
   - Each page registers lightweight page context (`route`, `shipmentId`, `activeMetrics`, `recommendedAgent`) via a `usePageAssistantContext()` hook:
     - `/` (Landing) -> General ClearPort AI Guide / L/C Auditor (public trade compliance Q&A or org-aware if signed in)
     - `/dashboard` -> Overview triage across at-risk shipments
     - `/audit/new` & `/audit/[id]` -> **L/C Auditor** + **HS Tariff Classifier** (auto-attaches active `SHP-*` context chip)
     - `/forecast` -> **Port Delay Forecaster** (auto-attaches current ETA, yard TEU, free days, L/C date)
     - `/optimize` -> **Cost Optimizer** (auto-attaches current scenario comparison)
   - Users see a removable **Context Chip** (e.g., `Context: SHP-2411 · Chattogram`) so they always know what the assistant can see.
5. **Four Specialized Agent Switcher Tabs**:
   - `L/C Auditor` (UCP 600 / MT700), `HS Classifier` (NBR 8-digit), `Port Forecaster` (Chattogram/Mongla/Dhaka), `Cost Optimizer` (amendment vs drayage).
   - Each agent retains its own conversation thread, starter prompt pills, streaming markdown tables/checklists (`react-markdown` + `remark-gfm`), source citation chips, and a `New chat` reset action.
6. **AI Guardrails in UI**:
   - Clear `Decision support · Not legal advice` footer disclaimer.
   - Structured citation badges linking back to UCP 600 articles, NBR tariff rulings, or uploaded document chunks.
   - If the assistant suggests a consequential action (e.g., applying a corrected invoice draft or initiating an L/C amendment draft), it renders an explicit **Human Approval Action Card** rather than silently mutating state.

```mermaid
sequenceDiagram
  participant Page as Active Next.js Page
  participant Store as Zustand (useAssistantStore)
  participant Panel as GlobalAIAssistant Drawer
  participant API as Express.js 5 API (/api/v1/ai/chat)
  participant PG as PostgreSQL + pgvector
  participant AI as Internal AI/ML Engine (Sec. 8 Adapter)

  Page->>Store: Register route & entity context (e.g. SHP-2411)
  Panel->>Store: Read activeAgent + contextChip + messages
  Panel->>API: POST /api/v1/ai/chat (Native Fetch stream + Cookie)
  API->>API: Auth + Org RBAC + Rate Limit + Guardrails
  API->>PG: Tenant-scoped hybrid FTS + pgvector retrieval
  PG-->>API: Authorized document chunks & NBR/UCP rules
  API->>AI: Internal authenticated request (or local dev adapter)
  AI-->>API: Streamed response deltas + verified citations
  API-->>Panel: Chunked text/event-stream from Express API
  Panel->>Store: Persist streamed message & citations
```

---

### 3.3 Update 2 — Persistent Left-Side Dashboard Sidebar (Show/Hide Clickable Across All Pages Including `/`)

Rather than rendering a separate dashboard section underneath the Landing Page hero, the **Dashboard navigation sidebar lives persistently on the left side across every page** (including `/`), with a clickable **Hide Dashboard** / **Show Dashboard** toggle.

#### UX & Layout Blueprint
1. **Persistent Left Maritime Sidebar (`AppSidebarShell` mounted in `app/layout.tsx`)**:
   - **Visible by default** on desktop (`w-60` sticky left maritime navy sidebar, `bg-sidebar`); collapses smoothly to `w-0` when hidden (and opens as a slide-in left drawer on mobile).
   - Contains the ClearPort AI Anchor brand + clickable **Hide (`PanelLeftClose`)** button and **5 operational module links** (no `AI Agents` link — **ClearPort AI** is always shown on every page via the floating assistant):
     1. **Dashboard** (`/dashboard`)
     2. **Document Audit** (`/audit/new`)
     3. **Port Forecast** (`/forecast`)
     4. **Optimizer** (`/optimize`)
     5. **Shipments** (`/shipments`)
2. **Clean Landing Page (`/`) Main Canvas**:
   - Top Hero Navbar includes the clickable **`Hide Dashboard` / `Show Dashboard`** toggle button (`aria-expanded`, `aria-controls="dashboard-left-sidebar"`, synced via Zustand `useSidebarStore`) and session-aware `Sign in` / org badge (no redundant `Open live demo` or `Open Dashboard` buttons since the left sidebar provides direct access).
   - Hero primary CTA stays focused on **`Try a document audit ->`** (`/audit/new`).
   - Main content stays clean and focused: Maritime Hero + Problem Stats + `How it works` + `Built for` + Footer (**no embedded dashboard block below the hero**).
3. **In-App Top Bar**:
   - When the left sidebar is hidden, a clean **`Show Dashboard`** (`PanelLeftOpen`) button appears on the left side of the top header bar to reopen it with one click.

---

### 3.4 Complete Page Inventory & Frontend State/Validation Map

| Route | Component Type | Forms / Validation | Client State (Zustand) | Primary API Endpoints |
|---|---|---|---|---|
| `/` | RSC + Client Hero Sidebar Toggle | None | `useSidebarStore`, `useAssistantStore` | `GET /api/v1/auth/me` (session-aware header) |
| `/login`, `/register` | Client Forms | **RHF + Zod** (`loginSchema`, `registerSchema`) | `useSessionStore` | `POST /api/v1/auth/login`, `POST /api/v1/auth/register`, `GET /api/v1/auth/me` |
| `/dashboard` | RSC Shell + Client Charts/Table | Quick filter | `useAssistantStore` | `GET /api/v1/dashboard/summary`, `GET /api/v1/shipments` |
| `/audit/new` | Client Interactive | **RHF + Zod** (5-doc file MIME/size validation + shipment metadata) | Upload & job poll state | `POST /api/v1/documents/presign`, `POST /api/v1/documents/complete`, `POST /api/v1/audits`, `GET /api/v1/audits/:id/status` |
| `/audit/[id]` | RSC + Client Diff/Approval | **RHF + Zod** (correction approval notes) | `useAssistantStore` (`SHP-*` context) | `GET /api/v1/audits/:id`, `POST /api/v1/audits/:id/corrected-draft`, `POST /api/v1/audits/:id/approve`, `GET /api/v1/audits/:id/export` |
| `/forecast` | Client Interactive | **RHF + Zod** (`forecastInputSchema`: ETA, TEU, free days, L/C date) | `useAssistantStore` (forecast context) | `POST /api/v1/ports/forecast`, `GET /api/v1/ports/turnaround` |
| `/optimize` | RSC + Client Comparison | **RHF + Zod** (scenario parameters) | `useAssistantStore` (optimizer context) | `POST /api/v1/finance/optimize`, `GET /api/v1/finance/scenarios/:shipmentId` |
| `/shipments` | RSC + Client Search/Filter | Debounced search + risk/port filter | `useAssistantStore` | `GET /api/v1/shipments?q=&port=&risk=&page=` |
| **All Pages (Persistent Overlay)** | Client `GlobalAIAssistant` | **RHF + Zod** (chat prompt input) | `useAssistantStore` (all 4 agents!) | `POST /api/v1/ai/chat` (streaming), `GET /api/v1/ai/conversations` |
| `/settings` | Client Tabs | **RHF + Zod** (org profile, invite member, RBAC role) | `useSessionStore` | `GET/PATCH /api/v1/organizations/current`, `GET /api/v1/audit-logs` |

### 3.5 Centralized Native Fetch API Client (`apps/web/src/lib/api-client.ts`)
- Built strictly on **Native `fetch`** (zero TanStack, zero Axios) targeting the **Express.js 5 Unified API Gateway** exclusively (`NEXT_PUBLIC_API_BASE_URL`, e.g., `http://localhost:4000/api/v1`) — the frontend **never** calls Python/FastAPI directly.
- Features:
  - Automatic `credentials: "include"` for HTTP-only session cookies.
  - Automatic CSRF token header (`X-CSRF-Token`) on state-changing requests (`POST`, `PATCH`, `PUT`, `DELETE`).
  - Correlation ID injection (`X-Request-Id`) for end-to-end tracing across Next.js -> Express.js 5 API -> BullMQ Workers -> Internal AI Service.
  - Typed unified response envelope parsing (`{ success, data, meta, error }`) and normalized `ApiError` class (`status`, `code`, `message`, `fieldErrors`, `requestId`).
  - Dedicated `streamChat()` helper using `fetch` + `ReadableStream` + `AbortController` to consume streaming AI responses directly from Express `POST /api/v1/ai/chat`.

---

## 4. Express.js 5 Unified API Gateway & Core Backend Plan

### 4.1 Middleware Pipeline & Request Lifecycle
Follows the exact pipeline in [unified_api_gateway_and_core_backend.webp](./architecture/unified_api_gateway_and_core_backend.webp) and [auth_and_secuirity_architecture.webp](./architecture/auth_and_secuirity_architecture.webp):

```mermaid
flowchart TD
  Req["Incoming HTTPS Request"] --> CID["1. Correlation ID + pino-http Logger"]
  CID --> Sec["2. Helmet Security Headers (CSP/HSTS) + Strict CORS Allowlist"]
  Sec --> Body["3. Payload Size Limits + Cookie Parser"]
  Body --> RL["4. express-rate-limit (Global + Stricter Auth/AI Buckets)"]
  RL --> Auth["5. Session Auth (Better Auth HTTP-only Cookie) / Service JWT"]
  Auth --> CSRF["6. CSRF Verification (State-Changing Cookie Requests)"]
  CSRF --> Val["7. Zod Validation (params, query, body)"]
  Val --> Authz["8. RBAC + Organization Membership + Resource Authorization"]
  Authz --> Route["9. /api/v1 Domain Router -> Controller -> Service -> Repository"]
  Route --> DB["PostgreSQL + Prisma (Organization-Scoped + RLS Context)"]
  Route --> Err["10. Centralized Express 5 Async Error Handler"]
```

- **Express 5 Native Async Errors**: Rejected promises in route handlers automatically forward to `errorHandler`, eliminating repetitive `try/catch` boilerplate.
- **Consistent Response Envelope**:
  - Success: `{ "success": true, "data": { ... }, "meta": { "requestId": "...", "pagination": { ... } } }`
  - Error: `{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [...] }, "meta": { "requestId": "..." } }`

---

### 4.2 Domain Modules & Versioned REST Endpoints (`/api/v1`)

#### A. Public & Health Endpoints (No Auth Required)
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/v1/health` | Liveness & readiness check (PostgreSQL, Redis, internal AI/ML adapter health) |
| `GET` | `/api/docs` | Interactive Swagger UI backed by OpenAPI 3.1 spec (`/api/docs/openapi.json`) |

#### B. Identity & Organizations (`identity`, `organizations`)
| Method | Endpoint | Auth / Role | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/auth/register` | Public | Create user (Argon2id hash) + default organization + HTTP-only session cookie |
| `POST` | `/api/v1/auth/login` | Public | Verify credentials, issue HTTP-only `Secure; SameSite=Lax` session cookie + CSRF token |
| `POST` | `/api/v1/auth/logout` | Session | Revoke server-side session & clear cookies |
| `GET` | `/api/v1/auth/me` | Session | Current user, active organization, RBAC role, permissions |
| `GET` | `/api/v1/organizations/current` | Member | Org profile, quotas, active members |
| `POST` | `/api/v1/organizations/members/invite` | `owner`/`admin` | Invite team member with role (`admin`, `operator`, `viewer`) |

#### C. Dashboard & Shipments (`dashboard`, `shipments`)
| Method | Endpoint | Auth / Role | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/dashboard/summary` | Member | Org-scoped KPIs (at-risk count, discrepancies caught, fees saved, avg audit time), active shipments, latest port turnaround |
| `GET` | `/api/v1/shipments` | Member | Paginated, searchable, filterable shipments list (`q`, `port`, `risk`, `status`) |
| `POST` | `/api/v1/shipments` | `operator`+ | Create new shipment (buyer, product, port, ETA, L/C expiry, free storage days) |
| `GET` | `/api/v1/shipments/:id` | Member (Resource check) | Detailed shipment view with linked documents, latest audit, forecast & scenarios |
| `PATCH` | `/api/v1/shipments/:id` | `operator`+ | Update ETA, L/C date, or status |

#### D. Document Management & Async Pipeline (`documents`)
| Method | Endpoint | Auth / Role | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/documents/presign` | `operator`+ | Validate file type/size/MIME -> return short-lived S3 presigned PUT URL + pending `TradeDocument` record |
| `POST` | `/api/v1/documents/:id/complete` | `operator`+ | Verify upload, queue malware scan + OCR/extraction/embedding job via **BullMQ** |
| `GET` | `/api/v1/documents/:id/download-url` | Member (Resource check) | Return short-lived presigned S3 GET URL |
| `GET` | `/api/v1/shipments/:id/documents` | Member | List documents & extraction status (`pending`, `processing`, `completed`, `failed`) |

#### E. Trade Compliance & L/C Audits (`compliance`)
| Method | Endpoint | Auth / Role | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/audits` | `operator`+ | Trigger async L/C UCP 600 + NBR 8-digit HS code audit job (Express + BullMQ worker) or sample-packet demo audit |
| `GET` | `/api/v1/audits/:id` | Member | Retrieve audit verdict, Field 45A vs Invoice diff, discrepancies (severity, UCP article, fix), HS code classifications |
| `GET` | `/api/v1/audits/:id/status` | Member | Poll granular BullMQ pipeline step progress (`extracting`, `ucp600_check`, `hs_check`, `drafting`, `completed`) |
| `POST` | `/api/v1/audits/:id/corrected-draft` | `operator`+ | Generate corrected commercial invoice/document wording draft |
| `POST` | `/api/v1/audits/:id/approve` | `admin`/`operator` | Human-in-the-loop approval of corrected draft (logged in `AuditLog`) |
| `GET` | `/api/v1/compliance/hs-codes/search` | Member | Hybrid FTS + pgvector lookup against Bangladesh NBR 8-digit tariff schedule |

#### F. Ports & Cost Optimizer (`ports`, `finance`)
| Method | Endpoint | Auth / Role | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/ports/snapshots/latest` | Member / Public telemetry | Latest yard TEU occupancy, vessels waiting, and free-time telemetry (Chattogram, Mongla, Dhaka Airport) |
| `GET` | `/api/v1/ports/turnaround` | Member | Multi-week historical turnaround series for Recharts |
| `POST` | `/api/v1/ports/forecast` | Member | Compute demurrage probability, risk tier, and sorted milestone timeline (ETA, expected gate-out, free-time end, L/C expiry) |
| `POST` | `/api/v1/finance/optimize` | Member | Compare intervention scenarios (ICD covered-van drayage, L/C amendment + delay, Mongla re-route, consolidation) & generate Supply Chain Head decision summary |

#### G. All-Time AI Assistant & Internal RAG (`ai`, `knowledge`, `audit`)
| Method | Endpoint | Auth / Role | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/ai/chat` | Session (or strictly rate-limited guest preview mode on `/`) | Unified Express.js 5 streaming endpoint for all 4 agents (`lc-auditor`, `hs-classifier`, `port-forecaster`, `cost-optimizer`). Accepts `{ agentId, messages, context?: { route, shipmentId, forecastInputs } }`. Runs tenant-scoped `pgvector` + FTS retrieval, enforces per-org token quotas & prompt-injection guardrails, and streams SSE/text deltas + structured citations directly from Express. |
| `GET` | `/api/v1/ai/conversations` | Session | Fetch persisted conversation threads per agent/shipment |
| `DELETE` | `/api/v1/ai/conversations/:id` | Session | Reset a thread |
| `POST` | `/api/v1/knowledge/search` | Member | Tenant-scoped hybrid PostgreSQL FTS + `pgvector` semantic search across authorized organization documents & compliance rules |
| `GET` | `/api/v1/audit-logs` | `admin`/`owner` | View security events, document actions, and AI request/response audit metadata (without raw sensitive document bodies) |

---

### 4.3 Core PostgreSQL + Prisma Data Model (Tenant-Isolated)

Aligned with [database_architecture.webp](./architecture/database_architecture.webp) and the `cp_*` domain schema:
- **Identity & Tenancy**: `Organization`, `User`, `Session`, `OrganizationMembership` (`owner | admin | operator | viewer`)
- **Operations**: `Shipment` (unique `(organizationId, shipmentReference)`), `TradeDocument` (S3 bucket/key, MIME, size, `extractionStatus`, metadata), `DocumentChunk` (`pgvector` embedding column + access labels + `organizationId`)
- **Compliance & Audits**: `DocumentAudit`, `AuditDiscrepancy` (`severity`, `ucpRule`, `field`, `foundValue`, `expectedValue`, `suggestedFix`, `status`), `HsClassification` (`declaredCode`, `suggestedCode`, `nbrRuling`), `HsTariffRule` (8-digit BD tariff + FTS `tsvector`)
- **Ports & Finance**: `PortSnapshot` (Chattogram/Mongla/Dhaka TEUs & turnaround), `OptimizationScenario`
- **AI & Governance**: `AiConversation`, `AiMessage` (with citations JSON & token usage), `BackgroundJob` (mirrors BullMQ state for UI polling), `AuditLog` (actor, org, action, resource, correlationId, metadata)
- **Row-Level Security (RLS)**: Prisma middleware sets `SET LOCAL app.current_org_id = ...` inside transactions so PostgreSQL RLS enforces tenant isolation at the database engine level.

---

### 4.4 BullMQ Asynchronous Processing & AI Guardrails
- **Queues (owned by Node.js / Express BullMQ workers; Sec. 8 Python AI/ML/OCR service called only over private internal HTTP, never directly consuming BullMQ or exposed to the frontend)**:
  1. `document-ingestion` (malware check -> S3 read -> internal HTTP call to Sec. 8 OCR/PDF extraction & embedding pipeline [PyMuPDF/PaddleOCR/sentence-transformers] or local dev stub -> persist to PostgreSQL + `pgvector`)
  2. `document-audit` (UCP 600 cross-check + NBR 8-digit HS code verification -> persist structured discrepancies & suggested wording fixes)
  3. `report-export` (PDF/corrected packet generation -> S3 private bucket)
  4. `notifications` (demurrage risk alerts)
- **Resilience**: Exponential backoff retries, job timeouts, idempotency keys (`shipmentId + contentHash`), dead-letter failed-job workflow, concurrency caps.
- **AI Security & Guardrails**:
  - Uploaded files and retrieved chunks wrapped as untrusted data delimiters before LLM prompts.
  - Deterministic backend authorization before any retrieval; LLMs never make permission decisions or execute arbitrary SQL.
  - Per-user and per-organization rate/token quotas stored in Redis.
  - Human-in-the-loop approval required for L/C draft finalization, shipment mutations, or financial/regulatory actions.

---

## 5. Phased Implementation Roadmap

### Phase 1 — Monorepo Foundation, Contracts & Express.js 5 Core Gateway
1. Initialize monorepo (`apps/web`, `apps/api`, `packages/contracts`) with TypeScript strict mode, ESLint, Prettier, Vitest.
2. Set up Express.js 5 app with complete middleware pipeline (`pino-http`, `helmet`, `cors`, `express-rate-limit`, Zod validator, centralized error handler, OpenAPI 3.1 + Swagger UI at `/api/docs`).
3. Define Prisma schema (PostgreSQL + pgvector) + seed script containing realistic ClearPort AI data (`Meghna Apparels Ltd.`, `SHP-2411`..`SHP-2391`, UCP 600 discrepancies, NBR HS tariff rulings, 7-week port turnaround snapshots).
4. Implement Better Auth (HTTP-only session cookies, Argon2id, CSRF) + RBAC + Organization authorization middleware.

### Phase 2 — Express Domain APIs, Streaming AI Module & BullMQ Workers
1. Implement `dashboard`, `shipments`, `ports`, `finance`, `compliance`, `documents`, `knowledge`, and `audit` modules in Express.js 5 using Controller -> Service -> Repository pattern.
2. Implement `POST /api/v1/ai/chat` streaming in the Express.js 5 AI gateway module with route/shipment context injection, 4 specialized agent prompts, token/rate guardrails, tenant-scoped `pgvector` retrieval, and a clean `InternalAiServiceAdapter` (calls Section 8 Python AI/ML service over private authenticated HTTP when configured, with a built-in deterministic streaming adapter for standalone local frontend/backend development).
3. Wire BullMQ + Redis Node.js workers for async document ingestion & audit job status progression (with clean fallback for local environments).
4. Write Vitest + Supertest integration tests for auth, tenant isolation, validation, dashboard, forecast, optimizer, and AI streaming.

### Phase 3 — Next.js App Router Frontend + ClearPort AI Design System
1. Port the exact Maritime Control Room design system (`styles.css` OKLCH tokens + `.dark` theme, `Space Grotesk` / `IBM Plex Sans` / `IBM Plex Mono`, shadcn/ui primitives, `RiskBadge`, `PageHeader`) into `apps/web` with **zero TanStack dependencies**.
2. Build the centralized Native Fetch API Client (`lib/api-client.ts`) talking exclusively to Express `/api/v1/*` and Zustand stores (`useSessionStore`, `useAssistantStore`, `useSidebarStore`).
3. Build **Update 2**: Persistent collapsible **Left-Side Dashboard Sidebar** (`AppSidebarShell` in `app/layout.tsx`, visible by default with clickable **Hide Dashboard** / **Show Dashboard** toggle) containing the 5 operational modules (`Dashboard`, `Document Audit`, `Port Forecast`, `Optimizer`, `Shipments`) across `/` and every in-app route, keeping the Landing Page (`/`) clean without a below-hero dashboard block.
4. Build **Update 1**: Persistent **All-Time ClearPort AI Assistant** mounted in `app/layout.tsx` (always shown on 100% of pages via the single floating bottom-right **ClearPort AI** launcher + `⌘K` shortcut — replacing the standalone `AI Agents` sidebar tab — opening an expandable drawer with route/shipment context chips, 4-agent switcher, streaming markdown from Express `POST /api/v1/ai/chat`, citations, and HITL approval cards).

### Phase 4 — Core Operational Pages & Verification
1. Build `/login`, `/register`, `/dashboard`, `/audit/new`, `/audit/[id]`, `/forecast`, `/optimize`, `/shipments`, and `/settings` wired end-to-end to Express `/api/v1/*` with React Hook Form + Zod.
2. Verify full flows with Vitest + React Testing Library, Supertest API tests, and Playwright E2E tests covering:
   - Persistent Left-Side Dashboard Sidebar Show/Hide toggle (visible by default -> hide -> show -> navigate all 5 modules from `/` and in-app pages)
   - All-Time ClearPort AI Assistant persistence and context-switching across 100% of pages streaming via Express `/api/v1/ai/chat`
   - Auth cookie flow, tenant isolation, document audit workflow, port forecast, and cost optimizer.

---

## 6. Observability, Quality, Security & Scope Boundaries (`# CLEARPORT AI.txt` Sec. 10–15)
- **Observability Hooks**: `pino` / `pino-http` structured JSON logs with `X-Request-Id` correlation IDs, OpenTelemetry tracing hooks, Prometheus `/metrics` readiness, Grafana-compatible metrics, and Sentry error reporting hooks.
- **Code & Dependency Security**: TypeScript `strict: true`, ESLint, Prettier, locked dependency versions, `npm audit`, OWASP ASVS / Top 10 controls (Helmet CSP, strict CORS, CSRF, XSS, parameterized Prisma/SQL, MIME/size validation, private S3 storage, secrets strictly in env vars).
- **Explicitly Deferred (Compatible by Design)**: AWS networking/infra, Cloudflare WAF/DNS config, Docker/deployment topology, CI/CD pipelines, production scaling/multi-region, disaster recovery, and distributed multi-GPU local LLM clusters remain cleanly decoupled from the application codebase.

---

## 7. Verification Plan
- **Automated Backend Tests (`Vitest` + `Supertest`)**: Middleware pipeline (rate limits, Helmet headers, Zod 400 errors), HTTP-only cookie auth & CSRF rejection, RBAC & cross-org isolation (403), `/api/v1/dashboard/summary`, `/api/v1/shipments`, `/api/v1/ports/forecast`, `/api/v1/finance/optimize`, and `/api/v1/ai/chat` streaming; OpenAPI contract validation; `k6` load-test script & OWASP ZAP / `npm audit` baseline checks.
- **Automated Frontend Tests (`Vitest` + React Testing Library)**: Left-side Dashboard sidebar Show/Hide accessibility (`aria-expanded`), Zustand assistant persistence across route changes, RHF+Zod form validation on `/forecast` and `/audit/new`, and strict verification of zero TanStack dependencies.
- **End-to-End & Visual Verification (`Playwright` / Browser)**: Verify Maritime Control Room typography/colors, persistent left-side Dashboard sidebar Show/Hide across `/` and all 5 operational routes, always-on bottom-right **ClearPort AI** assistant on every page, and live Swagger UI at `/api/docs`.
