import crypto from "node:crypto";
import { Router } from "express";
import { aiChatRequestSchema } from "@clearport/contracts";
import { env } from "../../config/env.js";
import { internalAiAdapter } from "../../integrations/ai-service.adapter.js";
import { badRequest, unauthorized } from "../../lib/http-error.js";
import { sendSuccess } from "../../lib/response.js";
import { aiRateLimiter } from "../../middleware/security.js";
import { validateBody } from "../../middleware/validate.js";
import { authRepo } from "../../repositories/auth.repo.js";
import { AGENTS, LATEST_PORT_SNAPSHOT, store } from "../../repositories/store.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

export const aiRouter = Router();
export const internalRetrievalRouter = Router();

interface RetrievedChunkDto {
  chunk_id: string;
  document_id: string;
  organization_id: string;
  document_type: string;
  page_number: number;
  text: string;
  score: number;
  access_labels: string[];
  metadata: Record<string, string>;
}

const REFERENCE_TRADE_CHUNKS: Array<{
  id: string;
  documentId: string;
  documentType: string;
  text: string;
  metadata: Record<string, string>;
}> = [
  {
    id: "ref-ucp600-art18",
    documentId: "ref-ucp600-rules",
    documentType: "compliance_rule",
    text: "UCP 600 Article 18(c): The description of the goods in a commercial invoice must correspond with that appearing in the credit (MT700 Field 45A).",
    metadata: { authority: "ICC UCP 600", article: "18(c)" },
  },
  {
    id: "ref-ucp600-art14",
    documentId: "ref-ucp600-rules",
    documentType: "compliance_rule",
    text: "UCP 600 Article 14(d): Data across documents (such as Packing List vs Bill of Lading gross weight) must not conflict.",
    metadata: { authority: "ICC UCP 600", article: "14(d)" },
  },
  {
    id: "ref-nbr-hs-polo",
    documentId: "ref-nbr-tariff",
    documentType: "hs_tariff_guide",
    text: "Bangladesh NBR 8-digit Customs Tariff: Men's knitted cotton polo shirts with collar & placket classify under HS 6105.10.00 (NOT 6109.10.00 T-shirts).",
    metadata: { authority: "NBR Bangladesh Customs", hs_code: "6105.10.00" },
  },
  {
    id: "ref-cpa-port-ops",
    documentId: "ref-cpa-operations",
    documentType: "port_advisory",
    text: `Chattogram Port Authority (CPA): Capacity ~${LATEST_PORT_SNAPSHOT.yardCapacityTeu} TEUs, free storage ${LATEST_PORT_SNAPSHOT.freeStorageDays} days, avg turnaround ${LATEST_PORT_SNAPSHOT.avgTurnaroundDays} days.`,
    metadata: { authority: "Chattogram Port Authority", port: "Chattogram" },
  },
];

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function lexicalScore(query: string, text: string): number {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return 0.25;
  const hay = text.toLowerCase();
  let matches = 0;
  for (const tok of tokens) {
    if (hay.includes(tok)) matches += 1;
  }
  return Number((0.15 + 0.85 * (matches / tokens.length)).toFixed(4));
}

internalRetrievalRouter.post("/search", async (req, res) => {
  const expectedToken = env.AI_SERVICE_TOKEN;
  if (expectedToken) {
    const provided = String(req.header("x-internal-service-token") ?? "");
    if (!provided || !constantTimeEquals(provided, expectedToken)) {
      throw unauthorized("Invalid internal service token.");
    }
  }

  const orgId = String(req.header("x-organization-id") ?? "").trim();
  if (!orgId) {
    throw badRequest("Missing X-Organization-ID header.");
  }

  const query = typeof req.body?.query === "string" ? req.body.query : "";
  const topK = Math.min(Math.max(Number(req.body?.top_k ?? 5) || 5, 1), 20);
  const documentIds: string[] | null = Array.isArray(req.body?.document_ids)
    ? req.body.document_ids.map(String)
    : null;

  const { shipments } = await tradeRepo.listShipments(orgId, { page: 1, limit: 50 });
  const candidates: RetrievedChunkDto[] = [];

  for (const s of shipments) {
    const text = `Shipment ${s.shipmentReference}: Buyer ${s.buyer}, Product ${s.product}, Port ${s.port}, ETA ${s.eta}, L/C Expiry ${s.lcExpiry}, Value USD ${s.valueUsd}, Risk ${s.risk}, Docs: ${s.docsSummary}.`;
    candidates.push({
      chunk_id: `shipment-${s.shipmentReference}`,
      document_id: s.shipmentReference,
      organization_id: orgId,
      document_type: "shipment_record",
      page_number: 1,
      text,
      score: lexicalScore(query, text),
      access_labels: ["standard"],
      metadata: { shipment_reference: s.shipmentReference, port: s.port, risk: s.risk },
    });
  }

  for (const ref of REFERENCE_TRADE_CHUNKS) {
    candidates.push({
      chunk_id: ref.id,
      document_id: ref.documentId,
      organization_id: orgId,
      document_type: ref.documentType,
      page_number: 1,
      text: ref.text,
      score: lexicalScore(query, ref.text),
      access_labels: ["standard"],
      metadata: ref.metadata,
    });
  }

  const filtered =
    documentIds && documentIds.length > 0
      ? candidates.filter(
          (c) => documentIds.includes(c.document_id) || c.document_type !== "shipment_record",
        )
      : candidates;

  filtered.sort((a, b) => b.score - a.score);
  res.json({ results: filtered.slice(0, topK) });
});

aiRouter.get("/agents", (req, res) => {
  sendSuccess(req, res, { agents: AGENTS });
});

aiRouter.post("/chat", aiRateLimiter, validateBody(aiChatRequestSchema), async (req, res) => {
  const orgId = req.sessionUser?.organizationId ?? "guest-preview";
  const userId = req.sessionUser?.id ?? "guest-preview";
  const requestId = req.requestId ?? "unknown";

  // Inject authoritative tenant-scoped shipment & audit context when authenticated (BUG-010)
  let auditContext: string | undefined;
  const shipmentRef = req.body.context?.shipmentId;
  if (req.sessionUser?.organizationId && shipmentRef) {
    const [shipment, audit] = await Promise.all([
      tradeRepo.getShipment(req.sessionUser.organizationId, shipmentRef).catch(() => null),
      tradeRepo.getAudit(req.sessionUser.organizationId, shipmentRef).catch(() => null),
    ]);
    const parts: string[] = [];
    if (shipment) {
      parts.push(
        `Shipment ${shipment.shipmentReference}: Buyer=${shipment.buyer}, Product=${shipment.product}, Port=${shipment.port}, ETA=${shipment.eta}, L/C Expiry=${shipment.lcExpiry}, Value=$${shipment.valueUsd}, Risk=${shipment.risk}, Docs=${shipment.docsSummary}.`,
      );
    }
    if (audit) {
      parts.push(`L/C Field 45A: ${audit.lcField45A}`);
      parts.push(`Invoice Description: ${audit.invoiceDescription}`);
      parts.push(`Corrected Draft: ${audit.correctedInvoiceDescription} (applied=${audit.correctedDraftApplied}, approved=${audit.humanApproved})`);
      if (audit.discrepancies.length > 0) {
        parts.push(
          `Discrepancies: ${audit.discrepancies
            .map((d) => `[${d.severity}${d.resolved ? "/RESOLVED" : ""}] ${d.document} ${d.field} (${d.rule}): Found="${d.found}" vs Expected="${d.expected}" | Fix: ${d.fix}`)
            .join(" ; ")}`,
        );
      }
      if (audit.hsCodes.length > 0) {
        parts.push(
          `HS Codes: ${audit.hsCodes
            .map((h) => `${h.item}: declared=${h.declared}, suggested=${h.suggested} (${h.status}) — ${h.ruling}`)
            .join(" ; ")}`,
        );
      }
    }
    if (parts.length > 0) {
      auditContext = parts.join("\n");
    }
  }

  if (req.sessionUser?.organizationId) {
    await authRepo.recordAuditLog({
      organizationId: req.sessionUser.organizationId,
      actorEmail: req.sessionUser.email,
      action: "AI_CHAT_REQUEST",
      resource: `agent:${req.body.agentId}`,
      requestId,
      metadata: {
        messageCount: req.body.messages.length,
        route: req.body.context?.route,
        shipmentId: shipmentRef,
      },
    });
  } else {
    store.recordAuditLog({
      organizationId: orgId,
      actorEmail: "guest-preview",
      action: "AI_CHAT_REQUEST",
      resource: `agent:${req.body.agentId}`,
      requestId,
      metadata: {
        messageCount: req.body.messages.length,
        route: req.body.context?.route,
      },
    });
  }

  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("X-Accel-Buffering", "no");

  const stream = internalAiAdapter.streamChat({
    organizationId: orgId,
    userId,
    requestId,
    payload: req.body,
    auditContext,
  });

  for await (const chunk of stream) {
    res.write(chunk);
  }
  res.end();
});
