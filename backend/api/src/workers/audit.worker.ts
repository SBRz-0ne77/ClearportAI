import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { isDatabaseEnabled } from "../lib/prisma.js";
import { processAuditJob, type AuditJobPayload } from "./audit.processor.js";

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
    await processAuditJob(job.data, {
      requestId: `worker-${job.id ?? job.data.auditId}`,
      attempts: job.attemptsMade + 1,
    });
  },
  { connection, concurrency: 4 },
);

worker.on("failed", (job, err) => {
  logger.error({ jobId: job?.id, err }, "BullMQ job failed");
});

logger.info("ClearPort AI BullMQ audit worker listening on clearport-document-audit");
