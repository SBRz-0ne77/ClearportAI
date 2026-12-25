import { Router } from "express";
import {
  optimizeRequestSchema,
  type OptimizationResultDto,
  type OptimizationScenarioDto,
} from "@clearport/contracts";
import { notFound } from "../../lib/http-error.js";
import { sendSuccess } from "../../lib/response.js";
import { validateBody } from "../../middleware/validate.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

export const financeRouter = Router();

function pluralDays(n: number): string {
  return `${n} ${n === 1 ? "day" : "days"}`;
}

financeRouter.post("/optimize", validateBody(optimizeRequestSchema), async (req, res) => {
  const { shipmentId, amendmentFeeUsd, delayDays, dailyStorageRiskUsd } = req.body;
  const amendmentTotal = amendmentFeeUsd + delayDays * dailyStorageRiskUsd;

  // Look up active shipment details & a real sibling shipment if authenticated
  let port = "Chattogram";
  let freeStorageDays = 4;
  let shipmentValueUsd = 180_000;
  let demurrageProb = 70;
  let consolidationLabel = "Consolidate with next scheduled vessel";

  if (req.sessionUser?.organizationId) {
    const { shipments } = await tradeRepo.listShipments(req.sessionUser.organizationId, {
      page: 1,
      limit: 50,
    });
    const active = shipments.find(
      (s) => s.shipmentReference.toLowerCase() === shipmentId.toLowerCase(),
    );
    if (!active && shipments.length > 0 && shipmentId !== "SHP-2411") {
      throw notFound(`Shipment '${shipmentId}' not found in your organization.`);
    }
    if (active) {
      port = active.port;
      freeStorageDays = active.freeStorageDays || 4;
      shipmentValueUsd = active.valueUsd || 100_000;
      demurrageProb = active.demurrageProbability || 50;
    }
    const sibling = shipments.find(
      (s) => s.shipmentReference.toLowerCase() !== shipmentId.toLowerCase(),
    );
    if (sibling) {
      consolidationLabel = `Consolidate with ${sibling.shipmentReference}`;
    }
  }

  const valueAdj = Math.min(180, Math.round(shipmentValueUsd / 3000));
  const riskAdj = Math.round(demurrageProb * 0.8);
  const isMongla = /mongla/i.test(port);
  const isAirport = /dhaka|airport|hsia/i.test(port);

  const drayageCost = isAirport
    ? 410 + Math.round(valueAdj * 0.5)
    : isMongla
      ? 520 + Math.round(valueAdj * 0.7)
      : 580 + valueAdj;

  const rerouteName = isMongla
    ? "Re-route via Chattogram Port"
    : isAirport
      ? "Shift to Chattogram sea-air multimodal"
      : "Re-route via Mongla Port";
  const rerouteCost = isAirport ? 890 + valueAdj : isMongla ? 1080 + riskAdj : 1090 + riskAdj;
  const rerouteNote = isMongla
    ? "Higher feeder frequency at Chattogram, but adds inland haulage and yard congestion risk."
    : isAirport
      ? "Lower freight than pure air express, but adds 2-day customs transfer time."
      : "Lower berth congestion at Mongla, but adds inland haulage cost.";

  const consolidateCost = 830 + Math.round(valueAdj * 1.1);

  const scenarios: OptimizationScenarioDto[] = [
    {
      id: "icd-drayage",
      name: isAirport
        ? "Priority cargo clearance at Dhaka Airport (HSIA)"
        : `Expedited covered-van to ${port} ICD`,
      costUsd: drayageCost,
      delayDays: 0,
      note: `Clears cargo within the ${freeStorageDays}-day free storage window with zero L/C delay.`,
      recommended: false,
    },
    {
      id: "lc-amendment",
      name: `L/C amendment + ${delayDays}-day delay`,
      costUsd: amendmentTotal,
      delayDays,
      note: `$${amendmentFeeUsd.toLocaleString("en-US")} amendment fee plus ${pluralDays(delayDays)} of storage risk.`,
      recommended: false,
    },
    {
      id: "mongla-reroute",
      name: rerouteName,
      costUsd: rerouteCost,
      delayDays: 2,
      note: rerouteNote,
      recommended: false,
    },
    {
      id: "consolidate",
      name: consolidationLabel,
      costUsd: consolidateCost,
      delayDays: 3,
      note: "Shares container freight, but adds 3 days transit risk near L/C cutoff.",
      recommended: false,
    },
  ];

  const cheapest = scenarios.reduce(
    (best, s) => (s.costUsd < best.costUsd ? s : best),
    scenarios[0]!,
  );
  for (const s of scenarios) {
    s.recommended = s.id === cheapest.id;
    if (s.recommended) {
      s.note = `${s.note} Lowest total cost.`;
    }
  }

  let decisionSummary: string;
  if (cheapest.id === "icd-drayage") {
    const savings = Math.max(0, amendmentTotal - cheapest.costUsd);
    decisionSummary = `Recommend ${cheapest.name} for $${cheapest.costUsd.toLocaleString("en-US")}. It clears the cargo inside the ${freeStorageDays}-day free storage window with 0 days delay — saving $${savings.toLocaleString("en-US")} compared to the L/C amendment route ($${amendmentTotal.toLocaleString("en-US")}) and avoiding buyer discrepancy risk.`;
  } else if (cheapest.id === "lc-amendment") {
    const savings = Math.max(0, drayageCost - cheapest.costUsd);
    decisionSummary = `Recommend ${cheapest.name} for $${cheapest.costUsd.toLocaleString("en-US")}. It is $${savings.toLocaleString("en-US")} cheaper than expedited ${port} clearance ($${drayageCost.toLocaleString("en-US")}); confirm buyer acceptance for the ${pluralDays(delayDays)} schedule shift before issuing the SWIFT MT707 amendment.`;
  } else {
    decisionSummary = `Recommend ${cheapest.name} for $${cheapest.costUsd.toLocaleString("en-US")} (${pluralDays(cheapest.delayDays)} delay), outperforming expedited drayage ($${drayageCost.toLocaleString("en-US")}) and L/C amendment ($${amendmentTotal.toLocaleString("en-US")}).`;
  }

  const result: OptimizationResultDto = {
    shipmentId,
    port,
    scenarios,
    recommendedScenario: cheapest,
    decisionSummary,
  };

  sendSuccess(req, res, result);
});
