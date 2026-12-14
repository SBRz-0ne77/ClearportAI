import { Router } from "express";
import { aiChatRequestSchema } from "@clearport/contracts";
import { internalAiAdapter } from "../../integrations/ai-service.adapter.js";
import { sendSuccess } from "../../lib/response.js";
import { resolveReadOrgId } from "../../middleware/auth.js";
import { aiRateLimiter } from "../../middleware/security.js";
import { validateBody } from "../../middleware/validate.js";
import { AGENTS, store } from "../../repositories/store.js";

export const aiRouter = Router();

aiRouter.get("/agents", (req, res) => {
  sendSuccess(req, res, { agents: AGENTS });
});

aiRouter.post("/chat", aiRateLimiter, validateBody(aiChatRequestSchema), async (req, res) => {
  const orgId = (await resolveReadOrgId(req)) ?? "demo-org";
  const userId = req.sessionUser?.id ?? "guest-preview";
  const requestId = req.requestId ?? "unknown";

  // Audit AI request metadata without logging raw sensitive document content
  store.recordAuditLog({
    organizationId: orgId,
    actorEmail: req.sessionUser?.email ?? "guest-preview",
    action: "AI_CHAT_REQUEST",
    resource: `agent:${req.body.agentId}`,
    requestId,
    metadata: {
      messageCount: req.body.messages.length,
      route: req.body.context?.route,
      shipmentId: req.body.context?.shipmentId,
    },
  });

  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("X-Accel-Buffering", "no");

  const stream = internalAiAdapter.streamChat({
    organizationId: orgId,
    userId,
    requestId,
    payload: req.body,
  });

  for await (const chunk of stream) {
    res.write(chunk);
  }
  res.end();
});
