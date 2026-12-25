import { Router } from "express";
import { portForecastSchema, type PortForecastResultDto, type RiskLevel } from "@clearport/contracts";
import { sendSuccess } from "../../lib/response.js";
import { validateBody } from "../../middleware/validate.js";
import { TURNAROUND_SERIES } from "../../repositories/store.js";
import { tradeRepo } from "../../repositories/trade.repo.js";

export const portsRouter = Router();

interface PortProfile {
  capacityTeu: number;
  baseTurnaroundDays: number;
  congestionSlope: number;
  baseRiskOffset: number;
}

const PORT_PROFILES: Record<"Chattogram" | "Mongla" | "Dhaka Airport", PortProfile> = {
  Chattogram: {
    capacityTeu: 49_000,
    baseTurnaroundDays: 3.0,
    congestionSlope: 3.5,
    baseRiskOffset: 0.16,
  },
  Mongla: {
    capacityTeu: 15_000,
    baseTurnaroundDays: 2.0,
    congestionSlope: 2.5,
    baseRiskOffset: 0.08,
  },
  "Dhaka Airport": {
    capacityTeu: 6_000,
    baseTurnaroundDays: 1.0,
    congestionSlope: 1.8,
    baseRiskOffset: 0.05,
  },
};

function formatCalendarDay(novDay: number): string {
  if (novDay <= 30) return `Nov ${novDay}`;
  return `Dec ${novDay - 30}`;
}

function computePortForecast(params: {
  port: "Chattogram" | "Mongla" | "Dhaka Airport";
  vesselEtaDay: number;
  yardTeu: number;
  freeStorageDays: number;
  lcLatestShipmentDay: number;
}): PortForecastResultDto {
  const profile = PORT_PROFILES[params.port];
  const utilization = Math.min(1.25, Math.max(0.05, params.yardTeu / profile.capacityTeu));
  const turnaroundDays = Math.max(
    1,
    Math.round(profile.baseTurnaroundDays + Math.max(0, utilization - 0.45) * profile.congestionSlope),
  );

  const expectedGateOutDay = params.vesselEtaDay + turnaroundDays;
  const freeTimeEndsDay = params.vesselEtaDay + params.freeStorageDays;
  const slackDays = params.lcLatestShipmentDay - expectedGateOutDay;
  const freeTimeOverrunDays = Math.max(0, expectedGateOutDay - freeTimeEndsDay);

  const rawProbability =
    profile.baseRiskOffset +
    utilization * 0.55 +
    freeTimeOverrunDays * 0.14 -
    (params.freeStorageDays - 4) * 0.06 -
    slackDays * 0.05;

  const baseProbability = Math.round(Math.min(0.97, Math.max(0.05, rawProbability)) * 100);
  const probability = slackDays < 0 ? Math.max(baseProbability, 88) : baseProbability;
  const risk: RiskLevel = probability >= 60 ? "high" : probability >= 35 ? "medium" : "low";
  const overdueDays = Math.abs(slackDays);
  const advisory =
    slackDays < 0
      ? `L/C cutoff breached at ${params.port}: expected gate-out (${turnaroundDays}d) misses the L/C latest shipment deadline by ${overdueDays} ${overdueDays === 1 ? "day" : "days"}. Request a SWIFT MT707 Field 44C amendment (UCP 600 Art. 10) or expedite routing immediately.`
      : probability >= 60
        ? `High risk at ${params.port}: expected gate-out (${turnaroundDays}d) threatens free storage. Act within 24 hours.`
        : probability >= 35
          ? `Moderate risk at ${params.port}: ${turnaroundDays}-day expected dwell. Pre-clear Bill of Entry and monitor daily.`
          : `Low risk at ${params.port}: ${turnaroundDays}-day expected turnaround clears comfortably inside free storage.`;

  const timeline = [
    {
      day: params.vesselEtaDay,
      dateLabel: formatCalendarDay(params.vesselEtaDay),
      label: "Vessel ETA",
    },
    {
      day: expectedGateOutDay,
      dateLabel: formatCalendarDay(expectedGateOutDay),
      label: `Expected gate-out (+${turnaroundDays}d)`,
    },
    {
      day: freeTimeEndsDay,
      dateLabel: formatCalendarDay(freeTimeEndsDay),
      label: "Free time ends",
    },
    {
      day: params.lcLatestShipmentDay,
      dateLabel: formatCalendarDay(params.lcLatestShipmentDay),
      label: "L/C latest shipment",
    },
  ].sort((a, b) => a.day - b.day);

  return {
    port: params.port,
    probability,
    risk,
    advisory,
    slackDays,
    timeline,
    turnaround: TURNAROUND_SERIES,
  };
}

portsRouter.get("/snapshots/latest", async (req, res) => {
  const snapshot = await tradeRepo.getLatestPortSnapshot("Chattogram");
  sendSuccess(req, res, { snapshot });
});

portsRouter.get("/turnaround", (req, res) => {
  sendSuccess(req, res, { turnaround: TURNAROUND_SERIES });
});

portsRouter.post("/forecast", validateBody(portForecastSchema), (req, res) => {
  const result = computePortForecast(req.body);
  sendSuccess(req, res, result);
});
