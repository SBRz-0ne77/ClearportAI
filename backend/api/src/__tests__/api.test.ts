import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app.js";

const app = createApp();

describe("ClearPort Express.js 5 API Gateway", () => {
  it("returns health envelope with X-Request-Id and Helmet security headers", async () => {
    const res = await request(app).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe("ok");
    expect(res.headers["x-request-id"]).toBeTruthy();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("exposes OpenAPI 3.1 JSON spec", async () => {
    const res = await request(app).get("/api/docs/openapi.json");
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe("3.1.0");
    expect(res.body.paths["/ai/chat"]).toBeDefined();
  });

  it("validates request bodies with Zod and returns 400 on bad forecast input", async () => {
    const res = await request(app).post("/api/v1/ports/forecast").send({
      vesselEtaDay: 99,
      yardTeu: 100,
      freeStorageDays: 0,
      lcLatestShipmentDay: 50,
    });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("BAD_REQUEST");
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });

  it("authenticates with Argon2id + HTTP-only cookie, enforces CSRF, RBAC, and tenant isolation", async () => {
    // 1. Owner login (Meghna Apparels)
    const ownerAgent = request.agent(app);
    const loginRes = await ownerAgent
      .post("/api/v1/auth/login")
      .send({ email: "rahim@meghnaapparels.com", password: "ClearPort2026!" });
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers["set-cookie"]?.[0]).toContain("HttpOnly");
    const csrfToken = loginRes.body.data.user.csrfToken as string;
    expect(csrfToken).toBeTruthy();

    // 2. Rejects state-changing mutation without CSRF token
    const noCsrfRes = await ownerAgent.post("/api/v1/audits/SHP-2411/approve").send({});
    expect(noCsrfRes.status).toBe(403);

    // 3. Allows HITL approval with valid CSRF token
    const approvedRes = await ownerAgent
      .post("/api/v1/audits/SHP-2411/approve")
      .set("X-CSRF-Token", csrfToken)
      .send({ approvalNote: "Verified Field 45A against MT700" });
    expect(approvedRes.status).toBe(200);
    expect(approvedRes.body.data.audit.humanApproved).toBe(true);

    // 4. Tenant isolation: Meghna Apparels CANNOT access Delta Knitwear's SHP-9901
    const crossTenantRes = await ownerAgent.get("/api/v1/shipments/SHP-9901");
    expect(crossTenantRes.status).toBe(404);

    // 5. RBAC: Viewer role CANNOT invite members or approve audits
    const viewerAgent = request.agent(app);
    const viewerLogin = await viewerAgent
      .post("/api/v1/auth/login")
      .send({ email: "nusrat@meghnaapparels.com", password: "ViewerPass2026!" });
    expect(viewerLogin.status).toBe(200);
    const viewerCsrf = viewerLogin.body.data.user.csrfToken as string;

    const forbiddenInvite = await viewerAgent
      .post("/api/v1/organizations/members/invite")
      .set("X-CSRF-Token", viewerCsrf)
      .send({ email: "newuser@meghnaapparels.com", role: "operator" });
    expect(forbiddenInvite.status).toBe(403);
  });

  it("returns dashboard summary, port forecast, and cost optimizer recommendations", async () => {
    const dash = await request(app).get("/api/v1/dashboard/summary");
    expect(dash.status).toBe(200);
    expect(dash.body.data.shipments.length).toBeGreaterThanOrEqual(5);

    const forecast = await request(app).post("/api/v1/ports/forecast").send({
      port: "Chattogram",
      vesselEtaDay: 24,
      yardTeu: 38000,
      freeStorageDays: 4,
      lcLatestShipmentDay: 29,
    });
    expect(forecast.status).toBe(200);
    expect(forecast.body.data.probability).toBeGreaterThanOrEqual(50);

    const opt = await request(app).post("/api/v1/finance/optimize").send({
      shipmentId: "SHP-2411",
      amendmentFeeUsd: 120,
      delayDays: 4,
      dailyStorageRiskUsd: 180,
    });
    expect(opt.status).toBe(200);
    expect(opt.body.data.recommendedScenario.id).toBe("icd-drayage");
  });

  it("supports Google Gmail auth provider discovery and Gmail session sign-in", async () => {
    const providers = await request(app).get("/api/v1/auth/providers");
    expect(providers.status).toBe(200);
    expect(typeof providers.body.data.googleOAuthConfigured).toBe("boolean");

    const badDomain = await request(app)
      .post("/api/v1/auth/google/dev")
      .send({ email: "user@notgmail.com" });
    expect(badDomain.status).toBe(400);

    const gmailRes = await request(app)
      .post("/api/v1/auth/google/dev")
      .send({ email: "teammate.clearport@gmail.com" });
    expect(gmailRes.status).toBe(200);
    expect(gmailRes.headers["set-cookie"]?.[0]).toContain("HttpOnly");
    expect(gmailRes.body.data.user.email).toBe("teammate.clearport@gmail.com");
    expect(gmailRes.body.data.user.csrfToken).toBeTruthy();
  });

  it("streams ClearPort AI assistant responses from Express /api/v1/ai/chat", async () => {
    const res = await request(app)
      .post("/api/v1/ai/chat")
      .send({
        agentId: "lc-auditor",
        messages: [{ role: "user", content: "Check Field 45A on SHP-2411" }],
        context: { route: "/audit/SHP-2411", shipmentId: "SHP-2411" },
      });
    expect(res.status).toBe(200);
    expect(res.text).toContain("UCP 600");
    expect(res.text).toContain("SHP-2411");
  });
});
