import { Router } from "express";
import { sendSuccess } from "../../lib/response.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { authRepo } from "../../repositories/auth.repo.js";

export const auditLogsRouter = Router();

auditLogsRouter.get("/", requireAuth, requireRole("owner", "admin"), async (req, res) => {
  const orgId = req.sessionUser!.organizationId;
  const logs = await authRepo.listAuditLogs(orgId, 100);
  sendSuccess(req, res, { logs });
});
