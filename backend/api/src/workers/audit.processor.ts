import { internalAiAdapter } from "../integrations/ai-service.adapter.js";
import { s3Adapter } from "../integrations/s3.adapter.js";
import {
  computeShipmentDemurrageProbability,
  deduplicateDiscrepancies,
  sanitizeDiscrepanciesForCompliance,
} from "../lib/document-parser.js";
import { logger } from "../lib/logger.js";
import { withOrgContext } from "../lib/prisma.js";

export interface AuditJobPayload {
  auditId: string;
  organizationId: string;
  shipmentId: string;
  documentContext?: string;
}

function summarizeShipmentDocs(
  openDiscrepancies: Array<{ severity: string }>,
  humanApproved: boolean,
): { docsSummary: string; risk: "high" | "medium" | "low" } {
  const count = openDiscrepancies.length;
  const highCount = openDiscrepancies.filter((d) => d.severity === "high").length;
  if (count === 0) {
    return {
      docsSummary: humanApproved ? "Approved · Clean" : "Clean packet",
      risk: "low",
    };
  }
  const issueLabel = `${count} ${count === 1 ? "issue" : "issues"}`;
  return {
    docsSummary: humanApproved ? `Approved · ${issueLabel}` : issueLabel,
    risk: highCount > 0 ? "high" : "medium",
  };
}

export async function processAuditJob(
  payload: AuditJobPayload,
  opts?: { requestId?: string; attempts?: number },
): Promise<void> {
  const startedAt = Date.now();
  const { auditId, organizationId, shipmentId } = payload;
  const requestId = opts?.requestId ?? `worker-${auditId}`;
  logger.info({ auditId, organizationId, shipmentId, requestId }, "Processing document audit job");

  try {
    await withOrgContext(organizationId, async (tx) => {
      await tx.documentAudit.update({
        where: { id: auditId },
        data: { status: "processing" },
      });
      await tx.backgroundJob.updateMany({
        where: { organizationId, jobType: "document_audit", status: "queued" },
        data: { status: "processing", attempts: opts?.attempts ?? 1 },
      });
    });

    const context = await withOrgContext(organizationId, async (tx) => {
      const [shipment, audit, documents, bgJob] = await Promise.all([
        tx.shipment.findUnique({ where: { id: shipmentId } }),
        tx.documentAudit.findUnique({ where: { id: auditId } }),
        tx.tradeDocument.findMany({ where: { shipmentId, organizationId } }),
        tx.backgroundJob.findFirst({
          where: { organizationId, jobType: "document_audit", status: "processing" },
          orderBy: { createdAt: "desc" },
        }),
      ]);
      return { shipment, audit, documents, bgJob };
    });

    if (!context.shipment || !context.audit) {
      throw new Error(`Missing shipment or audit record for auditId=${auditId}`);
    }

    const jobPayload = (context.bgJob?.payload ?? {}) as { documentContext?: string };
    const documentContext = payload.documentContext ?? jobPayload.documentContext ?? "";

    // 1. Ingest uploaded S3 documents into the Python AI service (if configured)
    for (const doc of context.documents) {
      try {
        const buffer = await s3Adapter.downloadObjectBuffer(doc.storageKey);
        const ok = await internalAiAdapter.ingestDocument({
          organizationId,
          userId: "system-worker",
          requestId,
          documentId: doc.id,
          documentType: doc.documentType,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          content: buffer,
        });
        if (ok) {
          await withOrgContext(organizationId, async (tx) => {
            await tx.tradeDocument.update({
              where: { id: doc.id },
              data: { extractionStatus: "completed" },
            });
          });
        }
      } catch (err) {
        logger.warn({ err, docId: doc.id }, "Document ingestion failed; continuing packet audit");
      }
    }

    // 2. Run LangGraph / Groq / Deterministic real-document packet audit
    const aiResult = await internalAiAdapter.auditPacket({
      organizationId,
      userId: "system-worker",
      requestId,
      shipmentId: context.shipment.shipmentReference,
      lcField45a: context.audit.lcField45A,
      invoiceDescription: context.audit.invoiceDescription,
      productDescription: context.shipment.product,
      documentContext,
    });

    // 3. Persist deduplicated discrepancies, all HS classifications, extracted fields, & sync shipment docsSummary
    await withOrgContext(organizationId, async (tx) => {
      const durationSeconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));

      if (aiResult) {
        const deduped = deduplicateDiscrepancies(
          sanitizeDiscrepanciesForCompliance(aiResult.discrepancies),
        );
        const lcField45A = aiResult.lc_field_45a?.trim() || context.audit!.lcField45A;
        const invoiceDescription =
          aiResult.invoice_description?.trim() || context.audit!.invoiceDescription;

        if (deduped.length > 0) {
          await tx.auditDiscrepancy.createMany({
            data: deduped.map((d) => ({
              auditId,
              severity:
                d.severity === "high" || d.severity === "medium" || d.severity === "low"
                  ? d.severity
                  : "medium",
              document: d.document ?? "Commercial Invoice",
              rule: d.rule ?? "UCP 600 Art. 14",
              field: d.field ?? "Field 45A",
              found: d.found ?? invoiceDescription,
              expected: d.expected ?? lcField45A,
              fix: d.fix ?? "Align invoice wording with L/C Field 45A.",
              resolved: false,
            })),
          });
        }

        const hsList =
          aiResult.hs_classifications && aiResult.hs_classifications.length > 0
            ? aiResult.hs_classifications
            : aiResult.hs_classification && typeof aiResult.hs_classification === "object"
              ? [
                  {
                    item: String(aiResult.hs_classification.item ?? context.shipment!.product),
                    declared: String(aiResult.hs_classification.declared ?? "Not declared"),
                    suggested: String(aiResult.hs_classification.suggested ?? "6105.10.00"),
                    status:
                      aiResult.hs_classification.status === "OK"
                        ? ("OK" as const)
                        : ("Reclassify" as const),
                    ruling: String(aiResult.hs_classification.ruling ?? "NBR Tariff Ruling"),
                  },
                ]
              : [];

        if (hsList.length > 0) {
          await tx.hsClassification.createMany({
            data: hsList.map((hs) => ({
              auditId,
              item: hs.item || context.shipment!.product,
              declared: hs.declared,
              suggested: hs.suggested,
              status: hs.status,
              ruling: hs.ruling,
            })),
          });
        }

        const estimatedFeesAvoidedUsd = deduped.reduce((sum, d) => {
          if (d.severity === "high") return sum + 125;
          if (d.severity === "medium") return sum + 75;
          return sum + 35;
        }, 0);

        await tx.documentAudit.update({
          where: { id: auditId },
          data: {
            status: "completed",
            lcField45A,
            invoiceDescription,
            correctedInvoiceDesc: aiResult.corrected_invoice_description || lcField45A,
            auditDurationSeconds: durationSeconds,
            estimatedFeesAvoidedUsd,
          },
        });

        // Sync shipment docsSummary, risk, & port-adjusted demurrageProbability (BUG-009, M2)
        const sync = summarizeShipmentDocs(
          deduped.map((d) => ({ severity: d.severity ?? "medium" })),
          false,
        );
        await tx.shipment.update({
          where: { id: shipmentId },
          data: {
            docsSummary: sync.docsSummary,
            risk: sync.risk,
            demurrageProbability: computeShipmentDemurrageProbability(
              context.shipment!.port,
              sync.risk,
            ),
          },
        });
      } else {
        await tx.documentAudit.update({
          where: { id: auditId },
          data: {
            status: "completed",
            auditDurationSeconds: durationSeconds,
            estimatedFeesAvoidedUsd: 0,
          },
        });
      }

      await tx.backgroundJob.updateMany({
        where: { organizationId, jobType: "document_audit", status: "processing" },
        data: { status: "completed", finishedAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          organizationId,
          actorEmail: "system-worker@clearport.ai",
          action: "AUDIT_COMPLETED",
          resource: `audit:${context.shipment!.shipmentReference}`,
          requestId,
          metadata: {
            discrepancyCount: aiResult?.discrepancy_count ?? 0,
          },
        },
      });
    });

    logger.info({ auditId, shipmentId }, "Document audit job completed");
  } catch (err) {
    logger.error({ auditId, shipmentId, err }, "Document audit job failed");
    await withOrgContext(organizationId, async (tx) => {
      await tx.documentAudit.update({
        where: { id: auditId },
        data: { status: "failed" },
      });
      await tx.backgroundJob.updateMany({
        where: { organizationId, jobType: "document_audit", status: "processing" },
        data: {
          status: "failed",
          errorMessage: err instanceof Error ? err.message : "Unknown error",
          finishedAt: new Date(),
        },
      });
    }).catch(() => {});
    throw err;
  }
}
