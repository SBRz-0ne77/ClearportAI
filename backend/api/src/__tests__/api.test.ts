import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app.js";
import {
  computeShipmentDemurrageProbability,
  extractPdfTextPureNode,
  runDeterministicDocumentAudit,
  sanitizeDiscrepanciesForCompliance,
} from "../lib/document-parser.js";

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

  it("blocks unauthenticated dashboard and shipment reads (BUG-002)", async () => {
    const dash = await request(app).get("/api/v1/dashboard/summary");
    expect(dash.status).toBe(401);

    const shp = await request(app).get("/api/v1/shipments");
    expect(shp.status).toBe(401);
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

  it("returns authenticated dashboard summary, port-aware forecast with valid dates, and non-contradictory cost optimizer", async () => {
    const agent = request.agent(app);
    const login = await agent
      .post("/api/v1/auth/login")
      .send({ email: "rahim@meghnaapparels.com", password: "ClearPort2026!" });
    expect(login.status).toBe(200);

    const dash = await agent.get("/api/v1/dashboard/summary");
    expect(dash.status).toBe(200);
    expect(dash.body.data.shipments.length).toBeGreaterThanOrEqual(5);

    // BUG-005 & BUG-006: Port selection changes probability, gate-out is always > ETA, Dec rollover works
    const ctgForecast = await request(app).post("/api/v1/ports/forecast").send({
      port: "Chattogram",
      vesselEtaDay: 28,
      yardTeu: 38000,
      freeStorageDays: 5,
      lcLatestShipmentDay: 29,
    });
    expect(ctgForecast.status).toBe(200);
    const ctgTimeline = ctgForecast.body.data.timeline as Array<{
      day: number;
      dateLabel: string;
      label: string;
    }>;
    const gateOut = ctgTimeline.find((t) => t.label.startsWith("Expected gate-out"));
    const freeEnds = ctgTimeline.find((t) => t.label === "Free time ends");
    expect(gateOut!.day).toBeGreaterThan(28);
    expect(freeEnds!.dateLabel).toBe("Dec 3");

    const monglaForecast = await request(app).post("/api/v1/ports/forecast").send({
      port: "Mongla",
      vesselEtaDay: 20,
      yardTeu: 12000,
      freeStorageDays: 5,
      lcLatestShipmentDay: 28,
    });
    expect(monglaForecast.status).toBe(200);
    const monglaGateOut = (
      monglaForecast.body.data.timeline as Array<{ day: number; label: string }>
    ).find((t) => t.label.startsWith("Expected gate-out"));
    expect(monglaGateOut!.day).toBeGreaterThan(20);
    expect(monglaForecast.body.data.probability).not.toBe(ctgForecast.body.data.probability);

    // BUG-013: Dynamic Cost Optimizer recommendation & summary when L/C amendment is cheapest
    const cheapAmend = await agent.post("/api/v1/finance/optimize").send({
      shipmentId: "SHP-2411",
      amendmentFeeUsd: 10,
      delayDays: 1,
      dailyStorageRiskUsd: 50,
    });
    expect(cheapAmend.status).toBe(200);
    expect(cheapAmend.body.data.recommendedScenario.id).toBe("lc-amendment");
    expect(cheapAmend.body.data.decisionSummary).toContain("L/C amendment + 1-day delay");
    expect(cheapAmend.body.data.decisionSummary).not.toContain("risks a buyer discount");
    expect(cheapAmend.body.data.recommendedScenario.note).toContain("1 day of storage risk");
  });

  it("extracts real uploaded document text, auto-creates shipment, audits dynamically, and syncs docsSummary (BUG-001, BUG-009, BUG-014)", async () => {
    const agent = request.agent(app);
    const login = await agent
      .post("/api/v1/auth/login")
      .send({ email: "rahim@meghnaapparels.com", password: "ClearPort2026!" });
    const csrfToken = login.body.data.user.csrfToken as string;

    // 1. Test /documents/extract with real text file upload
    const extractRes = await agent
      .post("/api/v1/documents/extract")
      .attach(
        "file",
        Buffer.from(
          "SWIFT MT700\nShipment Reference: SHP-7701\nApplicant: Nordic Knitwear AB\n:45A: Description of Goods: MEN'S 100% COTTON KNITTED POLO SHIRTS, HS 6105.10.00\n",
        ),
        { filename: "LC_SHP-7701.txt", contentType: "text/plain" },
      );
    expect(extractRes.status).toBe(200);
    expect(extractRes.body.data.detectedDocType).toBe("SWIFT MT700 Letter of Credit");
    expect(extractRes.body.data.extractedText).toContain("MEN'S 100% COTTON KNITTED POLO SHIRTS");

    // 2. Run dynamic audit with autoCreateShipment=true
    const createAudit = await agent
      .post("/api/v1/audits")
      .set("X-CSRF-Token", csrfToken)
      .send({
        autoCreateShipment: true,
        files: [
          {
            documentType: "SWIFT MT700 Letter of Credit",
            fileName: "LC_SHP-7701.txt",
            extractedText:
              "Shipment Reference: SHP-7701\nApplicant: Nordic Knitwear AB\nPort of Loading: Chattogram\n:44C: Latest Date of Shipment: Nov 29, 2026\n:45A: Description of Goods: MEN'S 100% COTTON KNITTED POLO SHIRTS, HS 6105.10.00",
          },
          {
            documentType: "Commercial Invoice",
            fileName: "CI_SHP-7701.txt",
            extractedText:
              "Buyer: Nordic Knitwear AB\nGoods Description: Mens cotton polo shirts, knitted\nDeclared HS Code: 6109.10.00",
          },
          {
            documentType: "Packing List",
            fileName: "PL_SHP-7701.txt",
            extractedText: "Gross Weight: 4,820 kg",
          },
          {
            documentType: "Bill of Lading",
            fileName: "BL_SHP-7701.txt",
            extractedText: "Shipped on Board Date: Nov 30, 2026\nGross Weight: 4,280 kg",
          },
        ],
      });
    expect(createAudit.status).toBe(201);
    const createdId = createAudit.body.data.audit.id as string;
    expect(createdId).toContain("SHP-7701");

    // 3. Verify real extracted Field 45A (no filename string) & real discrepancies
    const auditRes = await agent.get(`/api/v1/audits/${createdId}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.data.audit.lcField45A).toContain("MEN'S 100% COTTON KNITTED POLO SHIRTS");
    expect(auditRes.body.data.audit.invoiceDescription).toBe("Mens cotton polo shirts, knitted");
    expect(auditRes.body.data.audit.invoiceDescription).not.toContain("Uploaded packet");
    expect(auditRes.body.data.audit.discrepancies.length).toBeGreaterThanOrEqual(2);
    expect(auditRes.body.data.audit.hsCodes[0].suggested).toBe("6105.10.00");

    // 4. Verify shipment docsSummary synced from Pending audit to issue count
    const shpRes = await agent.get(`/api/v1/shipments/${createdId}`);
    expect(shpRes.status).toBe(200);
    expect(shpRes.body.data.shipment.docsSummary).toMatch(/issue/i);

    // 5. Apply corrected draft & verify Field 45A discrepancies are resolved
    const draftRes = await agent
      .post(`/api/v1/audits/${createdId}/corrected-draft`)
      .set("X-CSRF-Token", csrfToken)
      .send({});
    expect(draftRes.status).toBe(200);
    expect(draftRes.body.data.audit.correctedDraftApplied).toBe(true);
    const openField45a = (
      draftRes.body.data.audit.discrepancies as Array<{ field: string; resolved: boolean }>
    ).filter((d) => !d.resolved && /description|45a/i.test(d.field));
    expect(openField45a.length).toBe(0);

    // 6. BUG-007: Unaudited newly created shipment returns 404 (never fabricates fake audit)
    const createUnaudited = await agent
      .post("/api/v1/shipments")
      .set("X-CSRF-Token", csrfToken)
      .send({
        shipmentReference: "SHP-9051",
        buyer: "EuroStyle GmbH",
        product: "Cotton Denim Jeans",
        port: "Mongla",
        eta: "Dec 20",
        lcExpiry: "Dec 28",
        valueUsd: 62000,
        freeStorageDays: 4,
      });
    expect(createUnaudited.status).toBe(201);
    const missingAudit = await agent.get("/api/v1/audits/SHP-9051");
    expect(missingAudit.status).toBe(404);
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

  it("streams ClearPort AI assistant responses from Express /api/v1/ai/chat with active audit & RAG context (BUG-010)", async () => {
    const agent = request.agent(app);
    await agent
      .post("/api/v1/auth/login")
      .send({ email: "rahim@meghnaapparels.com", password: "ClearPort2026!" });

    // Verify RAG status endpoint shows indexed chunks from prior audit
    const ragStatus = await agent.get("/api/v1/ai/rag/status");
    expect(ragStatus.status).toBe(200);
    expect(ragStatus.body.data.embeddingDimension).toBe(768);
    expect(ragStatus.body.data.indexedChunks).toBeGreaterThan(0);

    // Verify internal RAG retrieval returns uploaded document chunks strictly scoped to org
    const retrieveMeghna = await request(app)
      .post("/api/v1/internal/retrieval/search")
      .set("X-Organization-ID", "org-meghna-apparels")
      .send({ query: "Nordic Knitwear polo shirts 4,820 kg", top_k: 5 });
    expect(retrieveMeghna.status).toBe(200);
    expect(
      (retrieveMeghna.body.results as Array<{ text: string }>).some((r) =>
        r.text.includes("Nordic Knitwear"),
      ),
    ).toBe(true);

    // Tenant isolation: Delta Knitwear must NOT retrieve Meghna Apparels' uploaded chunks
    const retrieveDelta = await request(app)
      .post("/api/v1/internal/retrieval/search")
      .set("X-Organization-ID", "org-delta-knitwear")
      .send({ query: "Nordic Knitwear polo shirts 4,820 kg", top_k: 5 });
    expect(retrieveDelta.status).toBe(200);
    expect(
      (retrieveDelta.body.results as Array<{ text: string }>).some((r) =>
        r.text.includes("Nordic Knitwear"),
      ),
    ).toBe(false);

    const res = await agent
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

  it("extracts real PDF files via /api/v1/documents/extract and pure-Node PDF fallback", async () => {
    const samplePdfPath = path.resolve(
      process.cwd(),
      "../doc_sample_test/CPA_Chattogram_Port_Doc_05_ffeb0648.pdf",
    );
    if (fs.existsSync(samplePdfPath)) {
      const pdfBuf = fs.readFileSync(samplePdfPath);
      const res = await request(app)
        .post("/api/v1/documents/extract")
        .attach("file", pdfBuf, {
          filename: "CPA_Chattogram_Port_Doc_05_ffeb0648.pdf",
          contentType: "application/pdf",
        });
      expect(res.status).toBe(200);
      expect(res.body.data.detectedDocType).toBe("Bangladesh Port / Customs Circular");
      expect(res.body.data.pages).toBeGreaterThanOrEqual(1);
    }

    // Minimal valid uncompressed PDF with BT...ET text operator to verify pure-Node fallback directly
    const minimalPdf = Buffer.from(
      "%PDF-1.4\n1 0 obj<< /Type /Page >>endobj\n2 0 obj<< /Length 74 >>stream\nBT /F1 12 Tf (SWIFT MT700 Field 45A: COTTON POLO SHIRTS HS 6105.10.00) Tj ET\nendstream\nendobj\n%%EOF",
      "latin1",
    );
    const pure = extractPdfTextPureNode(minimalPdf);
    expect(pure.text).toContain("COTTON POLO SHIRTS HS 6105.10.00");

    const uploadRes = await request(app)
      .post("/api/v1/documents/extract")
      .attach("file", minimalPdf, {
        filename: "LC_MINIMAL.pdf",
        contentType: "application/pdf",
      });
    expect(uploadRes.status).toBe(200);
    expect(uploadRes.body.data.extractedText).toContain("COTTON POLO SHIRTS");
  });

  it("serves Swagger UI on /api/docs and /api/docs/ without redirect loops (H3)", async () => {
    const res1 = await request(app).get("/api/docs");
    expect(res1.status).toBe(200);
    expect(res1.text).toContain("SwaggerUIBundle");
    expect(res1.text).toContain("/api/docs/openapi.json");

    const res2 = await request(app).get("/api/docs/");
    expect(res2.status).toBe(200);
    expect(res2.text).toContain("SwaggerUIBundle");
  });

  it("enforces UCP 600 compliance guardrails: blocks B/L backdating, fixes Art. 28 hallucination, catches 540 kg weight mismatch, and computes dynamic demurrage probability (C2, H1, H2, M2)", () => {
    const sanitized = sanitizeDiscrepanciesForCompliance([
      {
        severity: "high",
        document: "Bill of Lading",
        rule: "UCP 600 Article 28",
        field: "Shipped on Board Date",
        found: "Nov 30, 2026",
        expected: "On or before Nov 29, 2026",
        fix: "Request the carrier to issue a backdated B/L or amend the Bill of Lading shipment date.",
      },
    ]);
    expect(sanitized[0]?.rule).toBe("UCP 600 Art. 20(a)(ii) / Field 44C");
    expect(sanitized[0]?.fix).toContain("SWIFT MT707");
    expect(sanitized[0]?.fix).toContain("never backdate");

    const audit = runDeterministicDocumentAudit({
      shipmentProduct: "Men's 100% Cotton Knitted Polo Shirts",
      lcField45a: "MEN'S 100% COTTON KNITTED POLO SHIRTS, HS 6105.10.00",
      invoiceDescription: "Mens cotton polo t-shirts, HS 6109.10.00",
      documentContext: [
        "[SWIFT MT700 Letter of Credit - LC_SHP-3001.pdf]",
        ":20: LC-SE-2026-88412",
        ":44C: 2026-11-29",
        ":45A: MEN'S 100% COTTON KNITTED POLO SHIRTS, HS 6105.10.00",
        "",
        "[Packing List - PL_SHP-3001.pdf]",
        "Packing List Gross Weight: 4,820 kg",
        "",
        "[Bill of Lading - BL_SHP-3001.pdf]",
        "B/L NO. MAEU-88213-BD",
        "Shipped on Board Date: Nov 30, 2026",
        "B/L Gross Weight: 4,280 kg",
      ].join("\n"),
    });
    expect(audit.discrepancies.some((d) => /weight/i.test(d.field) && d.found.includes("4,820"))).toBe(true);
    expect(audit.discrepancies.some((d) => /20/.test(d.rule))).toBe(true);

    expect(computeShipmentDemurrageProbability("Chattogram", "high")).toBe(78);
    expect(computeShipmentDemurrageProbability("Chattogram", "low")).toBe(22);
    expect(computeShipmentDemurrageProbability("Dhaka Airport", "low")).toBe(14);
  });

  it("audits user-attached personal PDFs sent directly via /api/v1/ai/chat", async () => {
    const res = await request(app)
      .post("/api/v1/ai/chat")
      .send({
        agentId: "lc-auditor",
        messages: [{ role: "user", content: "Audit my personal attached PDF." }],
        attachments: [
          {
            fileName: "Personal_LC_Invoice.pdf",
            documentType: "SWIFT MT700 Letter of Credit",
            pages: 1,
            extractedText:
              ":20: LC-PERSONAL-2026-991\n:45A: MEN'S 100% COTTON KNITTED POLO SHIRTS, HS 6105.10.00\nCommercial Invoice: Mens cotton polo t-shirts HS 6109.10.00",
          },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.text).toContain("Personal_LC_Invoice.pdf");
    expect(res.text).toContain("6105.10.00");
  });

  it("handles malformed JSON with 400, enforces password/name validation, flags L/C cutoff breaches, and validates optimizer shipments", async () => {
    const badJson = await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send("{invalid-json");
    expect(badJson.status).toBe(400);
    expect(badJson.body.error.code).toBe("BAD_REQUEST");

    const weakReg = await request(app).post("/api/v1/auth/register").send({
      name: "<script>alert(1)</script>",
      organizationName: "Safe Org",
      email: "weakcheck@example.com",
      password: "aaaaaaaa",
    });
    expect(weakReg.status).toBe(400);

    const breached = await request(app).post("/api/v1/ports/forecast").send({
      port: "Mongla",
      vesselEtaDay: 26,
      yardTeu: 14000,
      freeStorageDays: 3,
      lcLatestShipmentDay: 5,
    });
    expect(breached.status).toBe(200);
    expect(breached.body.data.slackDays).toBeLessThan(0);
    expect(breached.body.data.advisory).toMatch(/cutoff breached/i);
    expect(breached.body.data.advisory).toMatch(/MT707/i);

    const agent = request.agent(app);
    await agent
      .post("/api/v1/auth/login")
      .send({ email: "rahim@meghnaapparels.com", password: "ClearPort2026!" });
    const missingOpt = await agent
      .post("/api/v1/finance/optimize")
      .send({ shipmentId: "SHP-DOES-NOT-EXIST" });
    expect(missingOpt.status).toBe(404);

    const monglaOpt = await agent
      .post("/api/v1/finance/optimize")
      .send({ shipmentId: "SHP-2402" });
    expect(monglaOpt.status).toBe(200);
    expect(monglaOpt.body.data.port).toBe("Mongla");
    const scenarioNames = (monglaOpt.body.data.scenarios as Array<{ name: string }>).map((s) => s.name);
    expect(scenarioNames.some((n) => /Re-route via Mongla/i.test(n))).toBe(false);
  });
});
