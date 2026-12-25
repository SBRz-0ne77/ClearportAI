import crypto from "node:crypto";
import { Router } from "express";
import { aiChatRequestSchema } from "@clearport/contracts";
import { env } from "../../config/env.js";
import { internalAiAdapter } from "../../integrations/ai-service.adapter.js";
import { runDeterministicDocumentAudit } from "../../lib/document-parser.js";
import { badRequest, unauthorized } from "../../lib/http-error.js";
import { ragEngine } from "../../lib/rag-engine.js";
import { sendSuccess } from "../../lib/response.js";
import { requireAuth } from "../../middleware/auth.js";
import { aiRateLimiter } from "../../middleware/security.js";
import { validateBody } from "../../middleware/validate.js";
import { authRepo } from "../../repositories/auth.repo.js";
import { AGENTS, store } from "../../repositories/store.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

export const aiRouter = Router();
export const internalRetrievalRouter = Router();

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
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

  const ragChunks = await ragEngine.retrieve({
    organizationId: orgId,
    query,
    topK,
    documentIds,
  });

  // Also include matching tenant shipment summaries if room remains
  const { shipments } = await tradeRepo.listShipments(orgId, { page: 1, limit: 25 });
  const shipmentChunks = shipments
    .filter((s) => !documentIds || documentIds.length === 0 || documentIds.includes(s.shipmentReference))
    .map((s) => ({
      chunk_id: `shipment-${s.shipmentReference}`,
      document_id: s.shipmentReference,
      organization_id: orgId,
      document_type: "shipment_record",
      page_number: 1,
      text: `Shipment ${s.shipmentReference}: Buyer ${s.buyer}, Product ${s.product}, Port ${s.port}, ETA ${s.eta}, L/C Expiry ${s.lcExpiry}, Value USD ${s.valueUsd}, Risk ${s.risk}, Docs: ${s.docsSummary}.`,
      score: 0.45,
      access_labels: ["standard"],
      metadata: {
        source: `Shipment ${s.shipmentReference}`,
        shipment_reference: s.shipmentReference,
        port: s.port,
        risk: s.risk,
      },
    }));

  const combined = [...ragChunks, ...shipmentChunks].sort((a, b) => b.score - a.score);
  res.json({ results: combined.slice(0, topK) });
});

aiRouter.get("/agents", (req, res) => {
  sendSuccess(req, res, { agents: AGENTS });
});

aiRouter.get("/rag/status", requireAuth, async (req, res) => {
  const status = await ragEngine.getStatus(req.sessionUser!.organizationId);
  sendSuccess(req, res, status);
});

aiRouter.post("/chat", aiRateLimiter, validateBody(aiChatRequestSchema), async (req, res) => {
  const orgId = req.sessionUser?.organizationId ?? "guest-preview";
  const userId = req.sessionUser?.id ?? "guest-preview";
  const requestId = req.requestId ?? "unknown";
  const lastUserMsg =
    [...(req.body.messages as Array<{ role: string; content: string }>)]
      .reverse()
      .find((m) => m.role === "user")?.content ?? "";

  const attachments = (req.body.attachments ?? []) as Array<{
    fileName: string;
    documentType?: string;
    extractedText: string;
    pages?: number;
    needsOcr?: boolean;
  }>;

  // 0. Index any personal PDF/document attachments directly into tenant RAG store so follow-up turns retrieve them too
  if (attachments.length > 0 && req.sessionUser?.organizationId) {
    await ragEngine.indexPacketDocuments({
      organizationId: req.sessionUser.organizationId,
      shipmentDbId: null,
      shipmentReference: req.body.context?.shipmentId ?? "CHAT-UPLOAD",
      files: attachments.map((a) => ({
        documentType: a.documentType ?? "Personal Upload",
        fileName: a.fileName,
        extractedText: a.extractedText,
      })),
    });
  }

  // 1. Retrieve tenant-scoped RAG chunks (uploaded DocumentChunks + NBR HsTariffRules + UCP 600 reference)
  const shipmentRef = req.body.context?.shipmentId;
  const retrievedChunks = await ragEngine.retrieve({
    organizationId: req.sessionUser?.organizationId ?? null,
    query: lastUserMsg,
    topK: 5,
    shipmentReference: shipmentRef,
  });

  // 2. Also inject active Shipment & DocumentAudit summary when authenticated on a shipment/audit route
  const contextParts: string[] = [];

  if (attachments.length > 0) {
    const combinedAttached = attachments
      .map((a) => {
        const header = `[${a.documentType ?? "Personal Document"} - ${a.fileName}${a.pages ? ` (${a.pages}p)` : ""}]`;
        const body = a.extractedText.trim()
          ? a.extractedText.trim().slice(0, 12_000)
          : "(Scanned/image-only PDF — no selectable text layer was extracted; ask user to paste key clauses or upload a text-searchable PDF.)";
        return `${header}\n${body}`;
      })
      .join("\n\n");

    const detAudit = runDeterministicDocumentAudit({
      shipmentProduct: attachments[0]?.fileName ?? "Uploaded Document",
      lcField45a: "",
      invoiceDescription: "",
      documentContext: combinedAttached,
    });
    const detSummary =
      detAudit.discrepancies.length > 0
        ? `\nDeterministic Pre-Check Findings:\n${detAudit.discrepancies
            .map(
              (d) =>
                `- [${d.severity.toUpperCase()}] ${d.document} (${d.rule}, ${d.field}): Found="${d.found}" vs Expected="${d.expected}" | Recommended Fix: ${d.fix}`,
            )
            .join("\n")}`
        : "";

    contextParts.push(
      `User-Attached Personal Document(s) for Direct Audit:\n${combinedAttached}${detSummary}`,
    );
  }
  if (req.sessionUser?.organizationId && shipmentRef) {
    const [shipment, audit] = await Promise.all([
      tradeRepo.getShipment(req.sessionUser.organizationId, shipmentRef).catch(() => null),
      tradeRepo.getAudit(req.sessionUser.organizationId, shipmentRef).catch(() => null),
    ]);
    if (shipment) {
      contextParts.push(
        `Shipment ${shipment.shipmentReference}: Buyer=${shipment.buyer}, Product=${shipment.product}, Port=${shipment.port}, ETA=${shipment.eta}, L/C Expiry=${shipment.lcExpiry}, Value=$${shipment.valueUsd}, Risk=${shipment.risk}, Docs=${shipment.docsSummary}.`,
      );
    }
    if (audit) {
      contextParts.push(`L/C Field 45A: ${audit.lcField45A}`);
      contextParts.push(`Invoice Description: ${audit.invoiceDescription}`);
      contextParts.push(
        `Corrected Draft: ${audit.correctedInvoiceDescription} (applied=${audit.correctedDraftApplied}, approved=${audit.humanApproved})`,
      );
      if (audit.discrepancies.length > 0) {
        contextParts.push(
          `Discrepancies: ${audit.discrepancies
            .map(
              (d) =>
                `[${d.severity}${d.resolved ? "/RESOLVED" : ""}] ${d.document} ${d.field} (${d.rule}): Found="${d.found}" vs Expected="${d.expected}" | Fix: ${d.fix}`,
            )
            .join(" ; ")}`,
        );
      }
      if (audit.hsCodes.length > 0) {
        contextParts.push(
          `HS Codes: ${audit.hsCodes
            .map((h) => `${h.item}: declared=${h.declared}, suggested=${h.suggested} (${h.status}) — ${h.ruling}`)
            .join(" ; ")}`,
        );
      }
    }
  }

  const ragContext = ragEngine.formatGroundedContext(retrievedChunks);
  if (ragContext) {
    contextParts.push(`Retrieved RAG Knowledge & Uploaded Document Chunks:\n${ragContext}`);
  }
  const auditContext = contextParts.length > 0 ? contextParts.join("\n\n") : undefined;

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
        ragChunksRetrieved: retrievedChunks.length,
        attachmentCount: attachments.length,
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
        ragChunksRetrieved: retrievedChunks.length,
        attachmentCount: attachments.length,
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
