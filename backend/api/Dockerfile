FROM node:22-slim AS builder
WORKDIR /app

RUN apt-get update && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY frontend/package.json ./frontend/
COPY frontend/tsconfig.base.json ./frontend/
COPY frontend/packages/contracts/package.json ./frontend/packages/contracts/
COPY frontend/apps/web/package.json ./frontend/apps/web/
COPY backend/api/package.json ./backend/api/

RUN npm ci --workspace=@clearport/contracts --workspace=@clearport/api --include-workspace-root

COPY frontend/packages/contracts ./frontend/packages/contracts
COPY backend/api ./backend/api

RUN npm run build --workspace=@clearport/contracts
RUN npx --workspace=@clearport/api prisma generate
RUN npm run build --workspace=@clearport/api

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN apt-get update && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/frontend/packages/contracts ./frontend/packages/contracts
COPY --from=builder /app/backend/api/dist ./backend/api/dist
COPY --from=builder /app/backend/api/prisma ./backend/api/prisma
COPY --from=builder /app/backend/api/package.json ./backend/api/package.json

WORKDIR /app/backend/api
EXPOSE 4000
CMD ["node", "dist/server.js"]
