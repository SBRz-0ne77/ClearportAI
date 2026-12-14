import { Router } from "express";
import type { DashboardSummaryDto } from "@clearport/contracts";
import { sendSuccess } from "../../lib/response.js";
import { resolveReadOrgId } from "../../middleware/auth.js";
import { authRepo } from "../../repositories/auth.repo.js";
import { TURNAROUND_SERIES } from "../../repositories/store.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

export const dashboardRouter = Router();

dashboardRouter.get("/summary", async (req, res) => {
  const orgId = await resolveReadOrgId(req);
  if (!orgId) {
    const portTelemetry = await tradeRepo.getLatestPortSnapshot("Chattogram");
    sendSuccess(req, res, {
      organizationName: "ClearPort Preview",
      userGreetingName: req.sessionUser?.name.split(" ")[0] ?? "there",
      kpis: [
        { label: "Shipments at risk", value: "0", sub: "of 0 active" },
        { label: "Discrepancies caught", value: "0", sub: "this month" },
        { label: "Fees & demurrage saved", value: "$0", sub: "since September" },
        { label: "Avg audit time", value: "—", sub: "per document packet" },
      ],
      shipments: [],
      turnaround: TURNAROUND_SERIES,
      portTelemetry,
    });
    return;
  }
  const [orgInfo, shipmentsRes, portTelemetry, metrics] = await Promise.all([
    authRepo.getOrganizationWithMembers(orgId),
    tradeRepo.listShipments(orgId, { page: 1, limit: 50 }),
    tradeRepo.getLatestPortSnapshot("Chattogram"),
    tradeRepo.getDashboardMetrics(orgId),
  ]);

  const orgShipments = shipmentsRes.shipments;
  const atRiskCount = orgShipments.filter((s) => s.risk !== "low").length;

  const summary: DashboardSummaryDto = {
    organizationName: orgInfo?.organization.name ?? "ClearPort Preview",
    userGreetingName: req.sessionUser?.name.split(" ")[0] ?? "there",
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
