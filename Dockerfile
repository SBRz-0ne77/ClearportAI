# ClearPort AI — Hugging Face Spaces (Docker SDK, 2 vCPU / 16 GB RAM Free Tier)
# Exposes the Express.js 5 API Gateway on port 7860 (HF Spaces default).

FROM node:22-slim AS builder
WORKDIR /app

RUN apt-get update && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY frontend/package.json ./frontend/
COPY frontend/tsconfig.base.json ./frontend/
COPY frontend/packages/contracts/package.json ./frontend/packages/contracts/
COPY frontend/apps/web/package.json ./frontend/apps/web/
COPY backend/api/package.json ./backend/api/

RUN npm ci --include=dev --workspace=@clearport/contracts --workspace=@clearport/api --include-workspace-root

COPY frontend/packages/contracts ./frontend/packages/contracts
COPY backend/api ./backend/api

RUN npm run build --workspace=@clearport/contracts
RUN npx --workspace=@clearport/api prisma generate
RUN npm run build --workspace=@clearport/api

FROM node:22-slim AS runner
WORKDIR /app

RUN apt-get update && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 1000 user

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=7860

COPY --from=builder --chown=user:user /app/node_modules ./node_modules
COPY --from=builder --chown=user:user /app/frontend/packages/contracts ./frontend/packages/contracts
COPY --from=builder --chown=user:user /app/backend/api/dist ./backend/api/dist
COPY --from=builder --chown=user:user /app/backend/api/prisma ./backend/api/prisma
COPY --from=builder --chown=user:user /app/backend/api/package.json ./backend/api/package.json

USER user
WORKDIR /app/backend/api

EXPOSE 7860
CMD ["node", "dist/server.js"]
