## Summary
<!-- Describe what this PR changes and why -->

## Target Branch
- [ ] `dev` (feature / bugfix integration)
- [ ] `staging` (pre-production QA release)
- [ ] `master` (production release — requires Team Lead approval)

## Scope
- [ ] Frontend (`frontend/apps/web`)
- [ ] Backend API / Prisma / Worker (`backend/api`)
- [ ] Shared Contracts (`frontend/packages/contracts`)
- [ ] Python AI / OCR / RAG Service (`chatbot/services/ai`)
- [ ] Infrastructure / CI-CD (`.github/`, `docker-compose.yml`, `Dockerfile`)

## Verification Checklist
- [ ] `npm run typecheck` passes locally
- [ ] `npm test` passes locally
- [ ] `pytest` passes in `chatbot/services/ai` (if AI service touched)
- [ ] No secrets, `.env` files, or credentials committed
