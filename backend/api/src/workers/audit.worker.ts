import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../config/env.js";
import { internalAiAdapter } from "../integrations/ai-service.adapter.js";
import { s3Adapter } from "../integrations/s3.adapter.js";
import { logger } from "../lib/logger.js";
import { isDatabaseEnabled, withOrgContext } from "../lib/prisma.js";
import type { AuditJobPayload } from "../queues/job-queue.js";

if (!env.REDIS_URL) {
  logger.error("REDIS_URL is required to run the BullMQ audit worker.");
  process.exit(1);
}

if (!isDatabaseEnabled()) {
  logger.error("DATABASE_URL is required to run the BullMQ audit worker.");
  process.exit(1);
}

const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

const worker = new Worker<AuditJobPayload>(
  "clearport-document-audit",
  async (job) => {
    const startedAt = Date.now();
    const { auditId, organizationId, shipmentId } = job.data;
    const requestId = `worker-${job.id ?? auditId}`;
    logger.info({ auditId, organizationId, shipmentId, requestId }, "Processing document audit job");

    await withOrgContext(organizationId, async (tx) => {
      await tx.documentAudit.update({
        where: { id: auditId },
        data: { status: "processing" },
      });
      await tx.backgroundJob.updateMany({
        where: { organizationId, jobType: "document_audit", status: "queued" },
        data: { status: "processing", attempts: job.attemptsMade + 1 },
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
    const documentContext = jobPayload.documentContext ?? "";

    // 1. Ingest uploaded S3 documents into the Python AI service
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

    // 2. Run LangGraph / Local LLM packet audit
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

    // 3. Persist discrepancies, HS classifications, and completion status
    await withOrgContext(organizationId, async (tx) => {
      if (aiResult) {
        if (aiResult.discrepancies.length > 0) {
          await tx.auditDiscrepancy.createMany({
            data: aiResult.discrepancies.map((d) => ({
              auditId,
              severity:
                d.severity === "high" || d.severity === "medium" || d.severity === "low"
                  ? d.severity
                  : "medium",
              document: d.document ?? "Commercial Invoice",
              rule: d.rule ?? "UCP 600 Art. 14",
              field: d.field ?? "Field 45A",
              found: d.found ?? context.audit!.invoiceDescription,
              expected: d.expected ?? context.audit!.lcField45A,
              fix: d.fix ?? "Align invoice wording with L/C Field 45A.",
              resolved: false,
            })),
          });
        }

        const hs = aiResult.hs_classification;
        if (hs && typeof hs === "object") {
          await tx.hsClassification.create({
            data: {
              auditId,
              item: context.shipment!.product,
              declared: String(hs.declared ?? "6109.10.00"),
              suggested: String(hs.suggested ?? "6105.10.00"),
              status: String(hs.status ?? "mismatch"),
              ruling: String(hs.ruling ?? "NBR Tariff Ruling"),
            },
          });
        }

        const durationSeconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        const estimatedFeesAvoidedUsd = aiResult.discrepancies.reduce((sum, d) => {
          if (d.severity === "high") return sum + 125;
          if (d.severity === "medium") return sum + 75;
          return sum + 35;
        }, 0);

        await tx.documentAudit.update({
          where: { id: auditId },
          data: {
            status: "completed",
            correctedInvoiceDesc: aiResult.corrected_invoice_description,
            auditDurationSeconds: durationSeconds,
            estimatedFeesAvoidedUsd,
          },
        });
      } else {
        const durationSeconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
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
  },
  { connection, concurrency: 4 },
);

worker.on("failed", async (job, err) => {
  logger.error({ jobId: job?.id, err }, "Document audit job failed");
  if (job?.data) {
    await withOrgContext(job.data.organizationId, async (tx) => {
      await tx.documentAudit.update({
        where: { id: job.data.auditId },
        data: { status: "failed" },
      });
      await tx.backgroundJob.updateMany({
        where: { organizationId: job.data.organizationId, jobType: "document_audit", status: "processing" },
        data: { status: "failed", errorMessage: err.message, finishedAt: new Date() },
      });
    }).catch(() => {});
  }
});

logger.info("ClearPort AI BullMQ audit worker listening on clearport-document-audit");
