FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY frontend/package.json ./frontend/
COPY frontend/tsconfig.base.json ./frontend/
COPY frontend/packages/contracts/package.json ./frontend/packages/contracts/
COPY frontend/apps/web/package.json ./frontend/apps/web/
COPY backend/api/package.json ./backend/api/

RUN npm ci --workspace=@clearport/contracts --workspace=@clearport/web --include-workspace-root

COPY frontend/packages/contracts ./frontend/packages/contracts
COPY frontend/apps/web ./frontend/apps/web

RUN npm run build --workspace=@clearport/contracts
RUN npm run build --workspace=@clearport/web

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

COPY --from=builder /app/frontend/apps/web/.next/standalone ./
COPY --from=builder /app/frontend/apps/web/.next/static ./frontend/apps/web/.next/static
COPY --from=builder /app/frontend/apps/web/public ./frontend/apps/web/public

EXPOSE 3000
CMD ["node", "frontend/apps/web/server.js"]
