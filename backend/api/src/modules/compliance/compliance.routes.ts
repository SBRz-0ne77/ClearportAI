import { Router } from "express";
import { approveAuditSchema, createAuditSchema } from "@clearport/contracts";
import { notFound } from "../../lib/http-error.js";
import { sendSuccess } from "../../lib/response.js";
import { requireAuth, requireRole, verifyCsrf } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { jobQueue } from "../../queues/job-queue.js";
import { authRepo } from "../../repositories/auth.repo.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

export const complianceRouter = Router();

complianceRouter.post(
  "/",
  requireAuth,
  verifyCsrf,
  validateBody(createAuditSchema),
  async (req, res) => {
    const orgId = req.sessionUser!.organizationId;
    const targetId = req.body.autoCreateShipment ? undefined : req.body.shipmentId;

    const created = await tradeRepo.createOrQueueAudit(
      orgId,
      targetId,
      req.body.files,
      Boolean(req.body.autoCreateShipment),
    );
    if (!created) {
      throw notFound(`Shipment '${targetId ?? "default"}' not found.`);
    }

    // Record AUDIT_STARTED before enqueueing so inline/serverless execution keeps chronological audit log order (L1)
    await authRepo.recordAuditLog({
      organizationId: orgId,
      actorEmail: req.sessionUser!.email,
      action: "AUDIT_STARTED",
      resource: `audit:${created.audit.id}`,
      requestId: req.requestId ?? "unknown",
      metadata: {
        fileCount: req.body.files.length,
        autoCreatedShipment: Boolean(req.body.autoCreateShipment),
      },
    });

    await jobQueue.enqueueAudit({
      auditId: created.dbAuditId,
      organizationId: orgId,
      shipmentId: created.dbShipmentId,
      documentContext: created.documentContext,
    });

    const finalAudit = process.env.VERCEL
      ? ((await tradeRepo.getAudit(orgId, created.audit.id)) ?? created.audit)
      : created.audit;

    sendSuccess(req, res, { audit: finalAudit }, 201);
  },
);

complianceRouter.get("/:id", requireAuth, async (req, res) => {
  const orgId = req.sessionUser!.organizationId;
  const id = String(req.params.id ?? "");
  const audit = await tradeRepo.getAudit(orgId, id);
  if (!audit) {
    throw notFound(`Audit '${id}' not found in your organization.`);
  }
  sendSuccess(req, res, { audit });
});

complianceRouter.get("/:id/status", requireAuth, async (req, res) => {
  const orgId = req.sessionUser!.organizationId;
  const id = String(req.params.id ?? "");
  const audit = await tradeRepo.getAudit(orgId, id);
  if (!audit) throw notFound(`Audit '${id}' not found.`);

  sendSuccess(req, res, {
    id: audit.id,
    status: audit.status,
    stepIndex: audit.stepIndex,
    steps: audit.steps,
  });
});

complianceRouter.post("/:id/corrected-draft", requireAuth, verifyCsrf, async (req, res) => {
  const orgId = req.sessionUser!.organizationId;
  const id = String(req.params.id ?? "");
  const audit = await tradeRepo.applyCorrectedDraft(orgId, id);
  if (!audit) {
    throw notFound(`Audit '${id}' not found.`);
  }
  sendSuccess(req, res, { audit });
});

complianceRouter.post(
  "/:id/approve",
  requireAuth,
  verifyCsrf,
  requireRole("owner", "admin", "operator"),
  validateBody(approveAuditSchema),
  async (req, res) => {
    const orgId = req.sessionUser!.organizationId;
    const id = String(req.params.id ?? "");
    const audit = await tradeRepo.approveAudit(orgId, id);
    if (!audit) throw notFound(`Audit '${id}' not found.`);

    await authRepo.recordAuditLog({
      organizationId: orgId,
      actorEmail: req.sessionUser!.email,
      action: "AUDIT_HUMAN_APPROVED",
      resource: `audit:${audit.id}`,
      requestId: req.requestId ?? "unknown",
      metadata: { approvalNote: req.body.approvalNote ?? null },
    });

    sendSuccess(req, res, { audit });
  },
);
