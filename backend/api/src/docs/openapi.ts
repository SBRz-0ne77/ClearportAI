export const openApiSpec = {
  openapi: "3.1.0",
  info: {
    title: "ClearPort AI — Unified Express.js 5 API Gateway",
    version: "1.0.0",
    description:
      "Production REST API Gateway for ClearPort AI trade compliance, UCP 600 L/C document auditing, Bangladesh NBR 8-digit HS tariff classification, port delay forecasting, cost optimization, and the always-on ClearPort AI assistant.",
  },
  servers: [{ url: "/api/v1", description: "Version 1 Public API" }],
  tags: [
    { name: "Health" },
    { name: "Identity" },
    { name: "Organizations" },
    { name: "Dashboard" },
    { name: "Shipments" },
    { name: "Documents" },
    { name: "Compliance & Audits" },
    { name: "Ports & Forecast" },
    { name: "Finance & Optimizer" },
    { name: "ClearPort AI Assistant" },
    { name: "Audit Logs" },
  ],
  paths: {
    "/health": {
      get: {
        tags: ["Health"],
        summary: "Liveness & readiness check",
        responses: { "200": { description: "Gateway healthy" } },
      },
    },
    "/auth/login": {
      post: {
        tags: ["Identity"],
        summary: "Authenticate with email & password (sets HTTP-only session cookie + CSRF token)",
        responses: { "200": { description: "Authenticated session" }, "401": { description: "Invalid credentials" } },
      },
    },
    "/auth/register": {
      post: {
        tags: ["Identity"],
        summary: "Create user + organization (Argon2id password hash)",
        responses: { "201": { description: "Registered and signed in" } },
      },
    },
    "/auth/logout": {
      post: {
        tags: ["Identity"],
        summary: "Revoke server-side session and clear HTTP-only cookie",
        responses: { "200": { description: "Signed out" } },
      },
    },
    "/auth/me": {
      get: {
        tags: ["Identity"],
        summary: "Retrieve current authenticated session, organization, role, and CSRF token",
        responses: { "200": { description: "Current session user" } },
      },
    },
    "/auth/providers": {
      get: {
        tags: ["Identity"],
        summary: "Check enabled SSO providers (Google OAuth 2.0 / Gmail)",
        responses: { "200": { description: "Provider availability" } },
      },
    },
    "/auth/google": {
      get: {
        tags: ["Identity"],
        summary: "Initiate Google Gmail OAuth 2.0 / OIDC login redirect",
        responses: { "302": { description: "Redirect to Google OAuth consent screen" } },
      },
    },
    "/auth/google/callback": {
      get: {
        tags: ["Identity"],
        summary: "Google OAuth 2.0 callback — validates state, issues HTTP-only session cookie",
        responses: { "302": { description: "Redirect to /dashboard" } },
      },
    },
    "/dashboard/summary": {
      get: {
        tags: ["Dashboard"],
        summary: "Organization-scoped KPIs, active shipments, port telemetry, and turnaround series",
        responses: { "200": { description: "Dashboard summary" } },
      },
    },
    "/shipments": {
      get: {
        tags: ["Shipments"],
        summary: "Search & filter organization shipments",
        responses: { "200": { description: "Paginated shipments" } },
      },
      post: {
        tags: ["Shipments"],
        summary: "Create a new shipment (requires operator/admin/owner role)",
        responses: { "201": { description: "Shipment created" } },
      },
    },
    "/shipments/{id}": {
      get: {
        tags: ["Shipments"],
        summary: "Get shipment details with resource-level tenant isolation",
        responses: { "200": { description: "Shipment detail" }, "404": { description: "Not found" } },
      },
    },
    "/documents/presign": {
      post: {
        tags: ["Documents"],
        summary: "Validate file MIME/size and return short-lived S3 presigned upload URL",
        responses: { "201": { description: "Presigned upload metadata" } },
      },
    },
    "/audits": {
      post: {
        tags: ["Compliance & Audits"],
        summary: "Create and queue an async UCP 600 + NBR 8-digit HS code document audit",
        responses: { "201": { description: "Audit queued" } },
      },
    },
    "/audits/{id}": {
      get: {
        tags: ["Compliance & Audits"],
        summary: "Get L/C Field 45A diff, discrepancies, and NBR HS tariff classifications",
        responses: { "200": { description: "Audit result" } },
      },
    },
    "/audits/{id}/corrected-draft": {
      post: {
        tags: ["Compliance & Audits"],
        summary: "Apply AI-generated Field 45A corrected wording draft",
        responses: { "200": { description: "Corrected draft ready" } },
      },
    },
    "/audits/{id}/approve": {
      post: {
        tags: ["Compliance & Audits"],
        summary: "Human-in-the-loop approval for corrected document packet",
        responses: { "200": { description: "Approved and audit-logged" } },
      },
    },
    "/ports/snapshots/latest": {
      get: {
        tags: ["Ports & Forecast"],
        summary: "Latest yard TEU occupancy & free-time telemetry",
        responses: { "200": { description: "Port telemetry" } },
      },
    },
    "/ports/forecast": {
      post: {
        tags: ["Ports & Forecast"],
        summary: "Compute demurrage probability and milestone timeline",
        responses: { "200": { description: "Forecast result" } },
      },
    },
    "/finance/optimize": {
      post: {
        tags: ["Finance & Optimizer"],
        summary: "Compare demurrage avoidance & L/C amendment cost scenarios",
        responses: { "200": { description: "Optimization scenarios" } },
      },
    },
    "/ai/agents": {
      get: {
        tags: ["ClearPort AI Assistant"],
        summary: "List the 4 specialized trade compliance agents and prompt starters",
        responses: { "200": { description: "Agent definitions" } },
      },
    },
    "/ai/chat": {
      post: {
        tags: ["ClearPort AI Assistant"],
        summary: "Streaming chat gateway for the always-on ClearPort AI Assistant",
        responses: { "200": { description: "Chunked UTF-8 text stream" } },
      },
    },
    "/organizations/current": {
      get: {
        tags: ["Organizations"],
        summary: "Current organization profile and RBAC member list",
        responses: { "200": { description: "Organization details" } },
      },
    },
    "/audit-logs": {
      get: {
        tags: ["Audit Logs"],
        summary: "Organization security & AI activity audit trail",
        responses: { "200": { description: "Audit logs" } },
      },
    },
  },
} as const;
