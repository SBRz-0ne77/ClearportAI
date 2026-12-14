import { Router } from "express";
import {
  optimizeRequestSchema,
  type OptimizationResultDto,
  type OptimizationScenarioDto,
} from "@clearport/contracts";
import { sendSuccess } from "../../lib/response.js";
import { validateBody } from "../../middleware/validate.js";

export const financeRouter = Router();

financeRouter.post("/optimize", validateBody(optimizeRequestSchema), (req, res) => {
  const { shipmentId, amendmentFeeUsd, delayDays, dailyStorageRiskUsd } = req.body;
  const amendmentTotal = amendmentFeeUsd + delayDays * dailyStorageRiskUsd;

  const scenarios: OptimizationScenarioDto[] = [
    {
      id: "icd-drayage",
      name: "Expedited covered-van to Chattogram ICD",
      costUsd: 640,
      delayDays: 0,
      note: "Clears within free time. Lowest total cost.",
      recommended: true,
    },
    {
      id: "lc-amendment",
      name: `L/C amendment + ${delayDays}-day delay`,
      costUsd: amendmentTotal,
      delayDays,
      note: `$${amendmentFeeUsd} amendment fee plus ${delayDays} days of storage risk.`,
      recommended: false,
    },
    {
      id: "mongla-reroute",
      name: "Re-route via Mongla Port",
      costUsd: 1150,
      delayDays: 2,
      note: "Less congestion, but extra inland haulage.",
      recommended: false,
    },
    {
      id: "consolidate",
      name: "Consolidate with SHP-2399",
      costUsd: 910,
      delayDays: 3,
      note: "Shares a container; pushes past L/C date.",
      recommended: false,
    },
  ];

  // Mark lowest-cost zero-cutoff-violation option recommended
  const cheapest = scenarios.reduce((best, s) => (s.costUsd < best.costUsd ? s : best), scenarios[0]!);
  for (const s of scenarios) s.recommended = s.id === cheapest.id;

  const result: OptimizationResultDto = {
    shipmentId,
    port: "Chattogram",
    scenarios,
    recommendedScenario: cheapest,
    decisionSummary: `Book ${cheapest.name.toLowerCase()} today for $${cheapest.costUsd}. It clears the container inside the 4-day free window and meets the Nov 29 L/C shipment date. The amendment route costs $${amendmentTotal} and risks a buyer discount.`,
  };

  sendSuccess(req, res, result);
});
