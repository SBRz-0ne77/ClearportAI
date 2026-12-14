import crypto from "node:crypto";
import { Router } from "express";
import argon2 from "argon2";
import { inviteMemberSchema } from "@clearport/contracts";
import { conflict, notFound } from "../../lib/http-error.js";
import { sendSuccess } from "../../lib/response.js";
import { requireAuth, requireRole, verifyCsrf } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { authRepo } from "../../repositories/auth.repo.js";

export const organizationsRouter = Router();

organizationsRouter.get("/current", requireAuth, async (req, res) => {
  const orgId = req.sessionUser!.organizationId;
  const result = await authRepo.getOrganizationWithMembers(orgId);
  if (!result) throw notFound("Organization not found");

  sendSuccess(req, res, {
    organization: result.organization,
    members: result.members,
    quotas: {
      aiRequestsPerMinute: 25,
      maxDocumentSizeMb: 25,
    },
  });
});

organizationsRouter.post(
  "/members/invite",
  requireAuth,
  verifyCsrf,
  requireRole("owner", "admin"),
  validateBody(inviteMemberSchema),
  async (req, res) => {
    const orgId = req.sessionUser!.organizationId;
    const email = (req.body.email as string).toLowerCase();
    if (await authRepo.emailExists(email)) {
      throw conflict("User already belongs to a ClearPort organization.");
    }

    const tempHash = await argon2.hash(crypto.randomBytes(16).toString("hex"), { type: argon2.argon2id });
    const member = await authRepo.inviteMember({
      organizationId: orgId,
      email,
      role: req.body.role,
      tempPasswordHash: tempHash,
    });

    await authRepo.recordAuditLog({
      organizationId: orgId,
      actorEmail: req.sessionUser!.email,
      action: "MEMBER_INVITED",
      resource: `user:${member.email}`,
      requestId: req.requestId ?? "unknown",
      metadata: { role: member.role },
    });

    sendSuccess(req, res, { member }, 201);
  },
);
