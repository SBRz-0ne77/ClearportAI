---
title: ClearPort AI API
emoji: 🚢
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
---

# ClearPort AI

**Catch the paperwork error before the cargo ships.**

ClearPort AI is an AI-assisted trade compliance and maritime logistics platform built for Bangladeshi exporters, importers, and C&F agents.

## Repository Structure

```text
clearportAI/
├── frontend/
│   ├── apps/web/               # Next.js 15 App Router frontend
│   ├── packages/contracts/     # Shared Zod schemas & TypeScript DTOs
│   └── docs/                   # Architecture diagrams & engineering standards
├── backend/
│   ├── api/                    # Express.js 5 API Gateway, Prisma ORM (PostgreSQL + pgvector + RLS), S3, BullMQ worker
│   └── doc_sample_test/        # Sample Bangladesh port & customs PDFs for QA
├── chatbot/
│   └── services/ai/            # Independent Python FastAPI AI / RAG / OCR / LangGraph service
├── .github/
│   ├── workflows/ci.yml        # Automated CI (Node typecheck/tests/build + Python lint/pytest + Compose check)
│   ├── workflows/cd.yml        # Automated AWS ECR + ECS deployment pipeline
│   ├── CODEOWNERS              # Team Lead review ownership (@SBRz-0ne77)
│   └── PULL_REQUEST_TEMPLATE.md
├── docker-compose.yml          # Full-stack local orchestration (Postgres+pgvector, Redis, AI, API, Worker, Web)
└── package.json                # Root npm workspace
```

## Branching & Collaboration Workflow

- **`master`** — Production branch (protected; deploys to AWS Production via CI/CD).
- **`staging`** — Pre-production QA branch (deploys to AWS Staging for release verification).
- **`dev`** — Primary team integration branch. All collaborators branch `feature/<name>` or `fix/<name>` off `dev` and open PRs back into `dev`.

## Quick Start (Local Development)

```bash
# 1. Start PostgreSQL (pgvector) and Redis
docker compose up -d postgres redis

# 2. Install dependencies & generate Prisma client
npm install
npm run build --workspace=@clearport/contracts
npx --workspace=@clearport/api prisma generate

# 3. Run migrations, apply RLS, and seed
cd backend/api
npx prisma migrate deploy
npm run prisma:seed

# 4. Run API, BullMQ Worker, and Web
npm run dev:api
npm run dev:worker
npm run dev:web
```
