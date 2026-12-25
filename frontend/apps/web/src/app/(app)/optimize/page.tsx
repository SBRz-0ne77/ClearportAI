"use client";

import { useEffect, useState } from "react";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { OptimizationResultDto, ShipmentDto } from "@clearport/contracts";
import { apiRequest } from "@/lib/api-client";
import { PageHeader } from "@/components/shared/RiskBadge";
import { useAssistantStore } from "@/stores/use-assistant-store";
import { useSessionStore } from "@/stores/use-session-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export default function OptimizePage() {
  const userId = useSessionStore((s) => s.user?.id);
  const [shipments, setShipments] = useState<ShipmentDto[]>([]);
  const [shipmentId, setShipmentId] = useState("SHP-2411");
  const [amendmentFeeInput, setAmendmentFeeInput] = useState("120");
  const [delayDaysInput, setDelayDaysInput] = useState("4");
  const [dailyStorageInput, setDailyStorageInput] = useState("180");
  const [data, setData] = useState<OptimizationResultDto | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const openAssistant = useAssistantStore((s) => s.open);

  const amendmentFeeUsd = Number(amendmentFeeInput);
  const delayDays = Number(delayDaysInput);
  const dailyStorageRiskUsd = Number(dailyStorageInput);

  const errors: Record<string, string> = {};
  if (!Number.isFinite(amendmentFeeUsd) || amendmentFeeUsd < 0 || amendmentFeeUsd > 5000) {
    errors.amendmentFeeUsd = "Enter a value between $0 and $5,000";
  }
  if (!Number.isInteger(delayDays) || delayDays < 0 || delayDays > 30) {
    errors.delayDays = "Enter a whole number between 0 and 30 days";
  }
  if (!Number.isFinite(dailyStorageRiskUsd) || dailyStorageRiskUsd < 0 || dailyStorageRiskUsd > 2000) {
    errors.dailyStorageRiskUsd = "Enter a value between $0 and $2,000";
  }
  const hasErrors = Object.keys(errors).length > 0;

  useEffect(() => {
    if (!userId) return;
    apiRequest<{ shipments: ShipmentDto[] }>("/shipments?limit=20")
      .then((res) => {
        setShipments(res.shipments);
        if (res.shipments[0]) {
          setShipmentId(res.shipments[0].shipmentReference);
        }
      })
      .catch(() => undefined);
  }, [userId]);

  useEffect(() => {
    if (hasErrors) return;
    let active = true;
    setFetchError(null);
    const timer = setTimeout(() => {
      apiRequest<OptimizationResultDto>("/finance/optimize", {
        method: "POST",
        body: JSON.stringify({
          shipmentId,
          amendmentFeeUsd,
          delayDays,
          dailyStorageRiskUsd,
        }),
      })
        .then((res) => {
          if (active) {
            setFetchError(null);
            setData(res);
          }
        })
        .catch((err: unknown) => {
          if (active) {
            setFetchError(
              err instanceof Error ? err.message : "Could not calculate optimization scenarios.",
            );
          }
        });
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [shipmentId, amendmentFeeUsd, delayDays, dailyStorageRiskUsd, hasErrors, retryTick]);

  if (!data && fetchError) {
    return (
      <div className="max-w-lg rounded-lg border border-destructive/40 bg-destructive/10 p-5 text-sm text-destructive">
        <p className="font-medium">Could not load cost optimization scenarios</p>
        <p className="mt-1 text-xs opacity-90">{fetchError}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-3"
          onClick={() => setRetryTick((t) => t + 1)}
        >
          Retry
        </Button>
      </div>
    );
  }

  if (!data) {
    return <div className="font-mono text-sm text-muted-foreground">Loading optimization scenarios…</div>;
  }

  return (
    <div>
      <PageHeader kicker={`${data.shipmentId} · ${data.port}`} title="Cheapest way to avoid demurrage">
        <Button type="button" variant="outline" onClick={() => window.print()}>
          Print summary
        </Button>
      </PageHeader>

      {fetchError && (
        <div
          role="alert"
          className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
        >
          <span>{fetchError}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRetryTick((t) => t + 1)}
          >
            Retry
          </Button>
        </div>
      )}

      <div className="mb-6 grid gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Label htmlFor="opt-shipment">Shipment</Label>
          {shipments.length > 0 ? (
            <select
              id="opt-shipment"
              value={shipmentId}
              onChange={(e) => setShipmentId(e.target.value)}
              className="mt-1 flex h-9 w-full rounded-md border bg-background px-3 py-1 text-sm"
            >
              {shipments.map((s) => (
                <option key={s.shipmentReference} value={s.shipmentReference}>
                  {s.shipmentReference} — {s.buyer}
                </option>
              ))}
            </select>
          ) : (
            <Input
              id="opt-shipment"
              value={shipmentId}
              onChange={(e) => setShipmentId(e.target.value)}
              className="mt-1 font-mono"
            />
          )}
        </div>
        <div>
          <Label htmlFor="opt-amend">L/C amendment fee (USD)</Label>
          <Input
            id="opt-amend"
            type="number"
            min={0}
            max={5000}
            value={amendmentFeeInput}
            onChange={(e) => setAmendmentFeeInput(e.target.value)}
            className="mt-1 font-mono"
          />
          {errors.amendmentFeeUsd && (
            <p className="mt-1 text-xs text-destructive">{errors.amendmentFeeUsd}</p>
          )}
        </div>
        <div>
          <Label htmlFor="opt-delay">Expected delay (days)</Label>
          <Input
            id="opt-delay"
            type="number"
            min={0}
            max={30}
            value={delayDaysInput}
            onChange={(e) => setDelayDaysInput(e.target.value)}
            className="mt-1 font-mono"
          />
          {errors.delayDays && <p className="mt-1 text-xs text-destructive">{errors.delayDays}</p>}
        </div>
        <div>
          <Label htmlFor="opt-storage">Daily storage risk (USD)</Label>
          <Input
            id="opt-storage"
            type="number"
            min={0}
            max={2000}
            value={dailyStorageInput}
            onChange={(e) => setDailyStorageInput(e.target.value)}
            className="mt-1 font-mono"
          />
          {errors.dailyStorageRiskUsd && (
            <p className="mt-1 text-xs text-destructive">{errors.dailyStorageRiskUsd}</p>
          )}
        </div>
      </div>

      {hasErrors && (
        <div
          role="alert"
          className="mb-6 rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
        >
          Fix the highlighted cost inputs above to recalculate optimization scenarios.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {data.scenarios.map((s) => (
          <div key={s.id} className={cn("rounded-lg border bg-card p-5", s.recommended && "border-accent shadow-signal")}>
            {s.recommended && <p className="mb-2 font-mono text-xs uppercase text-accent">Recommended</p>}
            <p className="font-display text-lg font-semibold">{s.name}</p>
            <p className="mt-1 text-sm text-muted-foreground">{s.note}</p>
            <div className="mt-4 flex gap-6 font-mono text-sm">
              <span>${s.costUsd.toLocaleString()}</span>
              <span>
                {s.delayDays} {s.delayDays === 1 ? "day" : "days"} delay
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="h-64 rounded-lg border bg-card p-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.scenarios} layout="vertical">
              <XAxis type="number" fontSize={11} />
              <YAxis type="category" dataKey="name" width={160} fontSize={11} />
              <Tooltip />
              <Bar dataKey="costUsd" isAnimationActive={false}>
                {data.scenarios.map((s) => (
                  <Cell key={s.id} fill={s.recommended ? "#d97706" : "#334155"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="rounded-lg bg-ink-gradient p-6 text-ink-foreground">
          <p className="font-mono text-xs uppercase text-accent">Decision summary · for Head of Supply Chain</p>
          <p className="mt-3 text-sm leading-relaxed">{data.decisionSummary}</p>
          <Button
            type="button"
            variant="secondary"
            className="mt-5"
            onClick={() =>
              openAssistant({
                agentId: "cost-optimizer",
                shipmentId: data.shipmentId,
                context: `${data.shipmentId} · ${data.port} Cost Optimizer`,
                prefillPrompt: `Compare ${data.recommendedScenario.name} ($${data.recommendedScenario.costUsd}) vs L/C amendment + ${delayDays}-day delay for ${data.shipmentId}.`,
              })
            }
          >
            Ask Cost Optimizer
          </Button>
        </div>
      </div>
    </div>
  );
}
