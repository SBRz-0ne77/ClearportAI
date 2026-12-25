import express from "express";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import { openApiSpec } from "./docs/openapi.js";
import { isDatabaseEnabled, prisma } from "./lib/prisma.js";
import { sendSuccess } from "./lib/response.js";
import { attachSessionMiddleware } from "./middleware/auth.js";
import { correlationMiddleware, httpLoggerMiddleware } from "./middleware/correlation.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { corsMiddleware, globalRateLimiter, helmetMiddleware } from "./middleware/security.js";
import { aiRouter, internalRetrievalRouter } from "./modules/ai/ai.routes.js";
import { auditLogsRouter } from "./modules/audit/audit-logs.routes.js";
import { complianceRouter } from "./modules/compliance/compliance.routes.js";
import { dashboardRouter } from "./modules/dashboard/dashboard.routes.js";
import { documentsRouter } from "./modules/documents/documents.routes.js";
import { financeRouter } from "./modules/finance/finance.routes.js";
import { identityRouter } from "./modules/identity/identity.routes.js";
import { organizationsRouter } from "./modules/organizations/organizations.routes.js";
import { portsRouter } from "./modules/ports/ports.routes.js";
import { shipmentsRouter } from "./modules/shipments/shipments.routes.js";

export function createApp() {
  const app = express();

  app.set("trust proxy", 1);

  // 1. Correlation ID + structured Pino HTTP logs
  app.use(correlationMiddleware);
  app.use(httpLoggerMiddleware);

  // 2. Security headers (Helmet) + strict CORS allowlist
  app.use(helmetMiddleware);
  app.use(corsMiddleware);

  // 3. Body size limits + cookies
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  // 4. Global rate limiting
  app.use(globalRateLimiter);

  // 5. OpenAPI 3.1 Docs + Swagger UI (direct HTML handler avoids Next.js/Vercel trailing-slash redirect loop)
  app.get("/api/docs/openapi.json", (_req, res) => {
    res.json(openApiSpec);
  });
  app.get(["/api/docs", "/api/docs/"], (_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>ClearPort AI — OpenAPI 3.1 Reference</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui-bundle.js"></script>
  <script>
    window.onload = function () {
      window.ui = SwaggerUIBundle({ url: "/api/docs/openapi.json", dom_id: "#swagger-ui" });
    };
  </script>
</body>
</html>`);
  });

  // 6. Session resolution (HTTP-only cookies)
  app.use(attachSessionMiddleware);

  // 7. Versioned Public API v1 Router
  const v1 = express.Router();

  v1.get("/health", async (req, res) => {
    let dbStatus = isDatabaseEnabled() ? "ok" : "in-memory-seeded-dev";
    if (isDatabaseEnabled()) {
      try {
        await prisma.$queryRaw`SELECT 1`;
      } catch {
        dbStatus = "unreachable";
      }
    }

    let aiStatus = env.AI_SERVICE_URL
      ? "configured"
      : env.LOCAL_LLM_URL
        ? `llm (${env.LOCAL_LLM_MODEL})`
        : "deterministic-dev-adapter";
    if (env.AI_SERVICE_URL) {
      try {
        const aiRes = await fetch(`${env.AI_SERVICE_URL}/health`, {
          signal: AbortSignal.timeout(2000),
        });
        aiStatus = aiRes.ok ? "ok" : `degraded (${aiRes.status})`;
      } catch {
        aiStatus = "unreachable";
      }
    }

    const healthy = dbStatus !== "unreachable";
    res.status(healthy ? 200 : 503);
    sendSuccess(req, res, {
      status: healthy ? "ok" : "degraded",
      service: "clearport-express-api-gateway",
      version: "1.0.0",
      runtime: {
        database: dbStatus,
        queue: env.REDIS_URL ? "bullmq+redis" : "in-process-dev",
        aiService: aiStatus,
      },
    });
  });

  v1.use("/auth", identityRouter);
  v1.use("/organizations", organizationsRouter);
  v1.use("/dashboard", dashboardRouter);
  v1.use("/shipments", shipmentsRouter);
  v1.use("/documents", documentsRouter);
  v1.use("/audits", complianceRouter);
  v1.use("/ports", portsRouter);
  v1.use("/finance", financeRouter);
  v1.use("/ai", aiRouter);
  v1.use("/internal/retrieval", internalRetrievalRouter);
  v1.use("/audit-logs", auditLogsRouter);

  app.use("/api/v1", v1);

  // 8. 404 + Centralized Express 5 Async Error Handler
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();
export default app;
