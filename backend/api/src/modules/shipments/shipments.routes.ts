import { Router } from "express";
import {
  createShipmentSchema,
  shipmentQuerySchema,
  type ShipmentQuery,
} from "@clearport/contracts";
import { conflict, notFound } from "../../lib/http-error.js";
import { sendSuccess } from "../../lib/response.js";
import {
  requireAuth,
  requireRole,
  resolveReadOrgId,
  verifyCsrf,
} from "../../middleware/auth.js";
import { validateBody, validateQuery } from "../../middleware/validate.js";
import { authRepo } from "../../repositories/auth.repo.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

export const shipmentsRouter = Router();

shipmentsRouter.get("/", validateQuery(shipmentQuerySchema), async (req, res) => {
  const orgId = await resolveReadOrgId(req);
  const query = req.validatedQuery as ShipmentQuery;
  if (!orgId) {
    sendSuccess(req, res, { shipments: [] }, 200, {
      page: query.page,
      limit: query.limit,
      total: 0,
      totalPages: 1,
    });
    return;
  }
  const result = await tradeRepo.listShipments(orgId, query);
  sendSuccess(req, res, { shipments: result.shipments }, 200, result.meta);
});

shipmentsRouter.get("/:id", async (req, res) => {
  const orgId = await resolveReadOrgId(req);
  if (!orgId) {
    throw notFound(`Shipment '${req.params.id}' not found in your organization.`);
  }
  const shipment = await tradeRepo.getShipment(orgId, req.params.id ?? "");
  if (!shipment) {
    throw notFound(`Shipment '${req.params.id}' not found in your organization.`);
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
