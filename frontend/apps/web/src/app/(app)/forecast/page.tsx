"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  portForecastSchema,
  type PortForecastInput,
  type PortForecastResultDto,
} from "@clearport/contracts";
import { apiRequest } from "@/lib/api-client";
import { PageHeader } from "@/components/shared/RiskBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function ForecastPage() {
  const [result, setResult] = useState<PortForecastResultDto | null>(null);

  const {
    register,
    watch,
    handleSubmit,
    formState: { errors },
  } = useForm<z.input<typeof portForecastSchema>, unknown, PortForecastInput>({
    resolver: zodResolver(portForecastSchema),
    defaultValues: {
      port: "Chattogram",
      vesselEtaDay: 24,
      yardTeu: 38000,
      freeStorageDays: 4,
      lcLatestShipmentDay: 29,
    },
  });

  const watched = watch();

  const submitForecast = async (values: PortForecastInput) => {
    try {
      const data = await apiRequest<PortForecastResultDto>("/ports/forecast", {
        method: "POST",
        body: JSON.stringify(values),
      });
      setResult(data);
    } catch {
      // handled gracefully via validation state
    }
  };

  useEffect(() => {
    const parsed = portForecastSchema.safeParse(watched);
    if (!parsed.success) return;
    const timer = setTimeout(() => {
      void submitForecast(parsed.data);
    }, 150);
    return () => clearTimeout(timer);
  }, [watched.port, watched.vesselEtaDay, watched.yardTeu, watched.freeStorageDays, watched.lcLatestShipmentDay]);

  const tone = !result
    ? "text-accent"
    : result.probability >= 60
      ? "text-destructive"
      : result.probability >= 35
        ? "text-warning"
        : "text-success";

  return (
    <div>
      <PageHeader kicker="Forecast" title="Port delay & demurrage risk" />

      <div className="grid gap-6 lg:grid-cols-3">
        <form onSubmit={handleSubmit(submitForecast)} className="space-y-4 rounded-lg border bg-card p-5">
          <div>
            <Label htmlFor="port">Port</Label>
            <select
              id="port"
              className="mt-1 flex h-9 w-full rounded-md border bg-background px-3 py-1 text-sm"
              {...register("port")}
            >
              <option value="Chattogram">Chattogram</option>
              <option value="Mongla">Mongla</option>
              <option value="Dhaka Airport">Dhaka Airport</option>
            </select>
          </div>
          <div>
            <Label htmlFor="vesselEtaDay">Vessel ETA (Nov day)</Label>
            <Input id="vesselEtaDay" type="number" className="mt-1 font-mono" {...register("vesselEtaDay")} />
            {errors.vesselEtaDay && <p className="mt-1 text-xs text-destructive">{errors.vesselEtaDay.message}</p>}
          </div>
          <div>
            <Label htmlFor="yardTeu">Yard congestion (TEUs)</Label>
            <Input id="yardTeu" type="number" className="mt-1 font-mono" {...register("yardTeu")} />
            {errors.yardTeu && <p className="mt-1 text-xs text-destructive">{errors.yardTeu.message}</p>}
          </div>
          <div>
            <Label htmlFor="freeStorageDays">Free storage days</Label>
            <Input id="freeStorageDays" type="number" className="mt-1 font-mono" {...register("freeStorageDays")} />
            {errors.freeStorageDays && (
              <p className="mt-1 text-xs text-destructive">{errors.freeStorageDays.message}</p>
            )}
          </div>
          <div>
            <Label htmlFor="lcLatestShipmentDay">L/C latest shipment (Nov day)</Label>
            <Input
              id="lcLatestShipmentDay"
              type="number"
              className="mt-1 font-mono"
              {...register("lcLatestShipmentDay")}
            />
            {errors.lcLatestShipmentDay && (
              <p className="mt-1 text-xs text-destructive">{errors.lcLatestShipmentDay.message}</p>
            )}
          </div>
        </form>

        <div className="flex flex-col items-center justify-center rounded-lg bg-ink-gradient p-6 text-center text-ink-foreground">
          <p className="font-mono text-xs uppercase text-accent">Demurrage probability</p>
          <p className={`font-display text-7xl font-semibold ${tone}`}>{result ? `${result.probability}%` : "…"}</p>
          <p className="mt-2 max-w-xs text-sm opacity-80">{result?.advisory ?? "Calculating port forecast…"}</p>
          <Button asChild variant="secondary" className="mt-4">
            <Link href="/optimize">See cheapest fix</Link>
          </Button>
        </div>

        <div className="rounded-lg border bg-card p-5">
          <p className="font-display font-semibold">Timeline</p>
          <ol className="mt-4 space-y-4 border-l pl-4">
            {(result?.timeline ?? []).map((t) => (
              <li key={t.label} className="relative">
                <span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full bg-accent" />
                <p className="font-mono text-xs text-muted-foreground">Nov {t.day}</p>
                <p className="text-sm">{t.label}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <div className="mt-6 rounded-lg border bg-card p-5">
        <p className="font-display font-semibold">Historical turnaround (days)</p>
        <div className="mt-4 h-64">
          <ResponsiveContainer>
            <LineChart data={result?.turnaround ?? []}>
              <CartesianGrid stroke="var(--border)" />
              <XAxis dataKey="week" fontSize={12} />
              <YAxis fontSize={12} width={28} />
              <Tooltip />
              <Legend />
              <Line dataKey="chattogram" name="Chattogram" stroke="var(--chart-1)" strokeWidth={2} />
              <Line dataKey="mongla" name="Mongla" stroke="var(--chart-2)" strokeWidth={2} />
              <Line dataKey="dhaka" name="Dhaka Airport" stroke="var(--chart-3)" strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
