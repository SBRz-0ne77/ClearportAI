import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { AUDIT_PIPELINE_STEPS, store } from "../repositories/store.js";

export interface AuditJobPayload {
  auditId: string;
  organizationId: string;
  shipmentId: string;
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

    // Standalone local dev async worker progression (idempotent & deterministic)
    const audit = store.audits.get(payload.auditId);
    if (!audit) return;

    audit.status = "processing";
    audit.stepIndex = 0;

    if (env.NODE_ENV === "test") {
      audit.stepIndex = AUDIT_PIPELINE_STEPS.length;
      audit.status = "completed";
      return;
    }

    AUDIT_PIPELINE_STEPS.forEach((_, idx) => {
      setTimeout(() => {
        const current = store.audits.get(payload.auditId);
        if (!current) return;
        current.stepIndex = idx + 1;
        if (idx + 1 >= AUDIT_PIPELINE_STEPS.length) {
          current.status = "completed";
        }
      }, (idx + 1) * 950);
    });
  }
}

export const jobQueue = new ClearPortJobQueue();
