import { Router } from "express";
import type { DashboardSummaryDto } from "@clearport/contracts";
import { sendSuccess } from "../../lib/response.js";
import { requireAuth } from "../../middleware/auth.js";
import { authRepo } from "../../repositories/auth.repo.js";
import { TURNAROUND_SERIES } from "../../repositories/store.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

export const dashboardRouter = Router();

dashboardRouter.get("/summary", requireAuth, async (req, res) => {
  const orgId = req.sessionUser!.organizationId;

  const [orgInfo, shipmentsRes, portTelemetry, metrics] = await Promise.all([
    authRepo.getOrganizationWithMembers(orgId),
    tradeRepo.listShipments(orgId, { page: 1, limit: 50 }),
    tradeRepo.getLatestPortSnapshot("Chattogram"),
    tradeRepo.getDashboardMetrics(orgId),
  ]);

  const orgShipments = shipmentsRes.shipments;
  const atRiskCount = orgShipments.filter((s) => s.risk !== "low").length;

  const summary: DashboardSummaryDto = {
    organizationName: orgInfo?.organization.name ?? req.sessionUser!.organizationName,
    userGreetingName: req.sessionUser!.name.split(" ")[0] ?? req.sessionUser!.name,
    kpis: [
      { label: "Shipments at risk", value: String(atRiskCount), sub: `of ${orgShipments.length} active` },
      { label: "Discrepancies caught", value: String(metrics.discrepanciesCaught), sub: "this month" },
      {
        label: "Fees & demurrage saved",
        value: `$${metrics.feesSavedUsd.toLocaleString("en-US")}`,
        sub: "from completed audits",
      },
      {
        label: "Avg audit time",
        value: metrics.avgAuditSeconds !== null ? `${metrics.avgAuditSeconds}s` : "—",
        sub: "per document packet",
      },
    ],
    shipments: orgShipments,
    turnaround: TURNAROUND_SERIES,
    portTelemetry,
  };

  sendSuccess(req, res, summary);
});
