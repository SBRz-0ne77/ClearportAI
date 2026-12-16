import { Router } from "express";
import {
  createShipmentSchema,
  shipmentQuerySchema,
  type ShipmentQuery,
} from "@clearport/contracts";
import { conflict, notFound } from "../../lib/http-error.js";
import { sendSuccess } from "../../lib/response.js";
import { requireAuth, requireRole, verifyCsrf } from "../../middleware/auth.js";
import { validateBody, validateQuery } from "../../middleware/validate.js";
import { authRepo } from "../../repositories/auth.repo.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

export const shipmentsRouter = Router();

shipmentsRouter.get("/", requireAuth, validateQuery(shipmentQuerySchema), async (req, res) => {
  const orgId = req.sessionUser!.organizationId;
  const query = req.validatedQuery as ShipmentQuery;
  const result = await tradeRepo.listShipments(orgId, query);
  sendSuccess(req, res, { shipments: result.shipments }, 200, result.meta);
});

shipmentsRouter.get("/:id", requireAuth, async (req, res) => {
  const orgId = req.sessionUser!.organizationId;
  const id = String(req.params.id ?? "");
  const shipment = await tradeRepo.getShipment(orgId, id);
  if (!shipment) {
    throw notFound(`Shipment '${id}' not found in your organization.`);
  }
  sendSuccess(req, res, { shipment });
});

shipmentsRouter.post(
  "/",
  requireAuth,
  verifyCsrf,
  requireRole("owner", "admin", "operator"),
  validateBody(createShipmentSchema),
  async (req, res) => {
    const orgId = req.sessionUser!.organizationId;
    const result = await tradeRepo.createShipment(orgId, req.body);
    if (result.conflict || !result.shipment) {
      throw conflict(`Shipment '${String(req.body.shipmentReference).toUpperCase()}' already exists.`);
    }

    await authRepo.recordAuditLog({
      organizationId: orgId,
      actorEmail: req.sessionUser!.email,
      action: "SHIPMENT_CREATED",
      resource: `shipment:${result.shipment.id}`,
      requestId: req.requestId ?? "unknown",
    });

    sendSuccess(req, res, { shipment: result.shipment }, 201);
  },
);
