import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../config/env.js";
import { internalAiAdapter } from "../integrations/ai-service.adapter.js";
import { deduplicateDiscrepancies } from "../lib/document-parser.js";
import { logger } from "../lib/logger.js";
import { isDatabaseEnabled } from "../lib/prisma.js";
import { AUDIT_PIPELINE_STEPS, store } from "../repositories/store.js";
import { processAuditJob, type AuditJobPayload } from "../workers/audit.processor.js";

export type { AuditJobPayload };

async function runInMemoryAuditJob(payload: AuditJobPayload): Promise<void> {
  const startedAt = Date.now();
  const audit = store.audits.get(payload.auditId);
  const shipment = store.shipments.get(payload.shipmentId);
  if (!audit || !shipment) return;

  audit.status = "processing";
  audit.stepIndex = 1;

  const aiResult = await internalAiAdapter.auditPacket({
    organizationId: payload.organizationId,
    userId: "system-worker",
    requestId: `inmem-${payload.auditId}`,
    shipmentId: shipment.shipmentReference,
    lcField45a: audit.lcField45A,
    invoiceDescription: audit.invoiceDescription,
    productDescription: shipment.product,
    documentContext: payload.documentContext ?? "",
  });

  if (aiResult) {
    const deduped = deduplicateDiscrepancies(aiResult.discrepancies);
    audit.lcField45A = aiResult.lc_field_45a?.trim() || audit.lcField45A;
    audit.invoiceDescription = aiResult.invoice_description?.trim() || audit.invoiceDescription;
    audit.correctedInvoiceDescription =
      aiResult.corrected_invoice_description?.trim() || audit.lcField45A;
    audit.discrepancies = deduped.map((d, idx) => ({
      id: `${shipment.shipmentReference}-d${idx + 1}`,
      severity:
        d.severity === "high" || d.severity === "medium" || d.severity === "low"
          ? d.severity
          : "medium",
      document: d.document ?? "Commercial Invoice",
      rule: d.rule ?? "UCP 600 Art. 14",
      field: d.field ?? "Goods description",
      found: d.found ?? audit.invoiceDescription,
      expected: d.expected ?? audit.lcField45A,
      fix: d.fix ?? "Align wording with L/C Field 45A.",
      resolved: false,
    }));
    audit.hsCodes =
      aiResult.hs_classifications && aiResult.hs_classifications.length > 0
        ? aiResult.hs_classifications
        : audit.hsCodes;
    audit.estimatedFeesAvoidedUsd = audit.discrepancies.reduce((sum, d) => {
      if (d.severity === "high") return sum + 125;
      if (d.severity === "medium") return sum + 75;
      return sum + 35;
    }, 0);

    const openCount = audit.discrepancies.length;
    const highCount = audit.discrepancies.filter((d) => d.severity === "high").length;
    shipment.docsSummary =
      openCount === 0 ? "Clean packet" : `${openCount} ${openCount === 1 ? "issue" : "issues"}`;
    shipment.risk = openCount === 0 ? "low" : highCount > 0 ? "high" : "medium";
  }

  audit.auditDurationSeconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
  audit.stepIndex = AUDIT_PIPELINE_STEPS.length;
  audit.status = "completed";
}

class ClearPortJobQueue {
  private bullQueue: Queue | null = null;

  constructor() {
    if (env.REDIS_URL) {
      const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
      this.bullQueue = new Queue("clearport-document-audit", {
        connection,
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: "exponential", delay: 1500 },
          removeOnComplete: 100,
          removeOnFail: 200,
        },
      });
      logger.info("BullMQ queue initialized with Redis backend");
    }
  }

  async enqueueAudit(payload: AuditJobPayload): Promise<void> {
    if (this.bullQueue) {
      await this.bullQueue.add("document_audit", payload, {
        jobId: `audit-${payload.auditId}`,
      });
      return;
    }

    const runInline = Boolean(process.env.VERCEL) || env.NODE_ENV === "test";

    if (isDatabaseEnabled()) {
      if (runInline) {
        await processAuditJob(payload);
        return;
      }
      void processAuditJob(payload).catch((err) => {
        logger.error({ err, auditId: payload.auditId }, "In-process audit job failed");
      });
      return;
    }

    if (runInline) {
      await runInMemoryAuditJob(payload);
      return;
    }

    void runInMemoryAuditJob(payload).catch((err) => {
      logger.error({ err, auditId: payload.auditId }, "In-memory audit job failed");
    });
  }
}

export const jobQueue = new ClearPortJobQueue();
