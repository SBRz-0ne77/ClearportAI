import { Router } from "express";
import { portForecastSchema, type PortForecastResultDto, type RiskLevel } from "@clearport/contracts";
import { sendSuccess } from "../../lib/response.js";
import { validateBody } from "../../middleware/validate.js";
import { TURNAROUND_SERIES } from "../../repositories/store.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

export const portsRouter = Router();

function computeDemurrageProbability(yardTeu: number, freeDays: number, slackDays: number): number {
  const congestion = Math.min(1, Math.max(0, (yardTeu - 25000) / 20000));
  const raw = 0.15 + congestion * 0.7 - (freeDays - 4) * 0.08 - slackDays * 0.06;
  return Math.round(Math.min(0.97, Math.max(0.03, raw)) * 100);
}

portsRouter.get("/snapshots/latest", async (req, res) => {
  const snapshot = await tradeRepo.getLatestPortSnapshot("Chattogram");
  sendSuccess(req, res, { snapshot });
});

portsRouter.get("/turnaround", (req, res) => {
  sendSuccess(req, res, { turnaround: TURNAROUND_SERIES });
});

portsRouter.post("/forecast", validateBody(portForecastSchema), (req, res) => {
  const { port, vesselEtaDay, yardTeu, freeStorageDays, lcLatestShipmentDay } = req.body;
  const slackDays = lcLatestShipmentDay - (vesselEtaDay + freeStorageDays);
  const probability = computeDemurrageProbability(yardTeu, freeStorageDays, slackDays);
  const risk: RiskLevel = probability >= 60 ? "high" : probability >= 35 ? "medium" : "low";
  const advisory =
    probability >= 60
      ? "High risk: act within 24 hours."
      : probability >= 35
        ? "Moderate risk: monitor daily."
        : "Low risk: on track.";

  const timeline = [
    { day: vesselEtaDay, label: "Vessel ETA" },
    { day: vesselEtaDay + 1 + Math.round((yardTeu - 30000) / 6000), label: "Expected gate-out" },
    { day: vesselEtaDay + freeStorageDays, label: "Free time ends" },
    { day: lcLatestShipmentDay, label: "L/C latest shipment" },
  ].sort((a, b) => a.day - b.day);

  const result: PortForecastResultDto = {
    port,
    probability,
    risk,
    advisory,
    slackDays,
    timeline,
    turnaround: TURNAROUND_SERIES,
  };

  sendSuccess(req, res, result);
});
