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
  const [amendmentFeeUsd, setAmendmentFeeUsd] = useState(120);
  const [delayDays, setDelayDays] = useState(4);
  const [dailyStorageRiskUsd, setDailyStorageRiskUsd] = useState(180);
  const [data, setData] = useState<OptimizationResultDto | null>(null);
  const openAssistant = useAssistantStore((s) => s.open);

  useEffect(() => {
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
    let active = true;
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
          if (active) setData(res);
        })
        .catch(() => undefined);
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [shipmentId, amendmentFeeUsd, delayDays, dailyStorageRiskUsd]);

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
            value={amendmentFeeUsd}
            onChange={(e) => setAmendmentFeeUsd(Number(e.target.value) || 0)}
            className="mt-1 font-mono"
          />
        </div>
        <div>
          <Label htmlFor="opt-delay">Expected delay (days)</Label>
          <Input
            id="opt-delay"
            type="number"
            min={1}
            max={30}
            value={delayDays}
            onChange={(e) => setDelayDays(Number(e.target.value) || 1)}
            className="mt-1 font-mono"
          />
        </div>
        <div>
          <Label htmlFor="opt-storage">Daily storage risk (USD)</Label>
          <Input
            id="opt-storage"
            type="number"
            min={0}
            value={dailyStorageRiskUsd}
            onChange={(e) => setDailyStorageRiskUsd(Number(e.target.value) || 0)}
            className="mt-1 font-mono"
          />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {data.scenarios.map((s) => (
          <div key={s.id} className={cn("rounded-lg border bg-card p-5", s.recommended && "border-accent shadow-signal")}>
            {s.recommended && <p className="mb-2 font-mono text-xs uppercase text-accent">Recommended</p>}
            <p className="font-display text-lg font-semibold">{s.name}</p>
            <p className="mt-1 text-sm text-muted-foreground">{s.note}</p>
            <div className="mt-4 flex gap-6 font-mono text-sm">
              <span>${s.costUsd.toLocaleString()}</span>
              <span>{s.delayDays} days delay</span>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="h-64 rounded-lg border bg-card p-4">
          <ResponsiveContainer>
            <BarChart data={data.scenarios} layout="vertical">
              <XAxis type="number" fontSize={11} />
              <YAxis type="category" dataKey="name" width={150} fontSize={11} />
              <Tooltip />
              <Bar dataKey="costUsd">
                {data.scenarios.map((s) => (
                  <Cell key={s.id} fill={s.recommended ? "var(--chart-1)" : "var(--chart-3)"} />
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
