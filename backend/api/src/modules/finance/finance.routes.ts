import { Router } from "express";
import {
  optimizeRequestSchema,
  type OptimizationResultDto,
  type OptimizationScenarioDto,
} from "@clearport/contracts";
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

  // Look up active shipment port & another real sibling shipment if authenticated
  let port = "Chattogram";
  let consolidationLabel = "Consolidate with next scheduled vessel";
  if (req.sessionUser?.organizationId) {
    const { shipments } = await tradeRepo.listShipments(req.sessionUser.organizationId, {
      page: 1,
      limit: 10,
    });
    const active = shipments.find((s) => s.shipmentReference === shipmentId);
    if (active) port = active.port;
    const sibling = shipments.find((s) => s.shipmentReference !== shipmentId);
    if (sibling) {
      consolidationLabel = `Consolidate with ${sibling.shipmentReference}`;
    }
  }

  const drayageCost = 640;
  const monglaCost = 1150;
  const consolidateCost = 910;

  const scenarios: OptimizationScenarioDto[] = [
    {
      id: "icd-drayage",
      name: `Expedited covered-van to ${port} ICD`,
      costUsd: drayageCost,
      delayDays: 0,
      note: "Clears container within free storage time with zero L/C delay.",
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
      name: "Re-route via Mongla Port",
      costUsd: monglaCost,
      delayDays: 2,
      note: "Lower berth congestion, but adds inland haulage cost.",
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
    decisionSummary = `Recommend ${cheapest.name} for $${cheapest.costUsd.toLocaleString("en-US")}. It clears the container inside the 4-day free storage window with 0 days delay — saving $${savings.toLocaleString("en-US")} compared to the L/C amendment route ($${amendmentTotal.toLocaleString("en-US")}) and avoiding buyer discrepancy risk.`;
  } else if (cheapest.id === "lc-amendment") {
    const savings = Math.max(0, drayageCost - cheapest.costUsd);
    decisionSummary = `Recommend ${cheapest.name} for $${cheapest.costUsd.toLocaleString("en-US")}. It is $${savings.toLocaleString("en-US")} cheaper than expedited ${port} ICD drayage ($${drayageCost.toLocaleString("en-US")}); confirm buyer acceptance for the ${pluralDays(delayDays)} schedule shift before issuing the SWIFT MT707 amendment.`;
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
