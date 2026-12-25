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
import { useLocaleStore } from "@/stores/use-locale-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const PORT_DEFAULT_TEU: Record<"Chattogram" | "Mongla" | "Dhaka Airport", number> = {
  Chattogram: 38000,
  Mongla: 9500,
  "Dhaka Airport": 3200,
};

function formatTimelineDate(day: number, dateLabel?: string): string {
  if (dateLabel) return dateLabel;
  return day <= 30 ? `Nov ${day}` : `Dec ${day - 30}`;
}

export default function ForecastPage() {
  const locale = useLocaleStore((s) => s.locale);
  const [result, setResult] = useState<PortForecastResultDto | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const {
    register,
    watch,
    setValue,
    handleSubmit,
    formState: { errors },
  } = useForm<z.input<typeof portForecastSchema>, unknown, PortForecastInput>({
    resolver: zodResolver(portForecastSchema),
    mode: "onChange",
    defaultValues: {
      port: "Chattogram",
      vesselEtaDay: 24,
      yardTeu: 38000,
      freeStorageDays: 4,
      lcLatestShipmentDay: 29,
    },
  });

  const watched = watch();
  const hasValidationErrors = Object.keys(errors).length > 0;

  const submitForecast = async (values: PortForecastInput) => {
    try {
      const data = await apiRequest<PortForecastResultDto>("/ports/forecast", {
        method: "POST",
        body: JSON.stringify(values),
      });
      setFetchError(null);
      setResult(data);
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Could not load port forecast.");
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

  const portRegister = register("port");

  return (
    <div>
      <PageHeader
        kicker={locale === "bn" ? "বন্দর পূর্বাভাস" : "Forecast"}
        title={locale === "bn" ? "বন্দর বিলম্ব ও ডেমারেজ ঝুঁকি" : "Port delay & demurrage risk"}
      />

      {fetchError && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
        >
          {fetchError}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <form
          noValidate
          onSubmit={handleSubmit(submitForecast)}
          className="space-y-4 rounded-lg border bg-card p-5"
        >
          <div>
            <Label htmlFor="port">Port</Label>
            <select
              id="port"
              className="mt-1 flex h-9 w-full rounded-md border bg-background px-3 py-1 text-sm"
              {...portRegister}
              onChange={(e) => {
                void portRegister.onChange(e);
                const nextPort = e.target.value as "Chattogram" | "Mongla" | "Dhaka Airport";
                if (PORT_DEFAULT_TEU[nextPort]) {
                  setValue("yardTeu", PORT_DEFAULT_TEU[nextPort], { shouldValidate: true });
                }
              }}
            >
              <option value="Chattogram">Chattogram (49,000 TEU cap)</option>
              <option value="Mongla">Mongla (15,000 TEU cap)</option>
              <option value="Dhaka Airport">Dhaka Airport (6,000 TEU-eq cap)</option>
            </select>
          </div>
          <div>
            <Label htmlFor="vesselEtaDay">Vessel ETA (Nov day 1–30)</Label>
            <Input
              id="vesselEtaDay"
              type="number"
              min={1}
              max={30}
              className="mt-1 font-mono"
              {...register("vesselEtaDay")}
            />
            {errors.vesselEtaDay && <p className="mt-1 text-xs text-destructive">{errors.vesselEtaDay.message}</p>}
          </div>
          <div>
            <Label htmlFor="yardTeu">Yard congestion (TEUs)</Label>
            <Input
              id="yardTeu"
              type="number"
              min={500}
              max={80000}
              className="mt-1 font-mono"
              {...register("yardTeu")}
            />
            {errors.yardTeu && <p className="mt-1 text-xs text-destructive">{errors.yardTeu.message}</p>}
          </div>
          <div>
            <Label htmlFor="freeStorageDays">Free storage days (1–21)</Label>
            <Input
              id="freeStorageDays"
              type="number"
              min={1}
              max={21}
              className="mt-1 font-mono"
              {...register("freeStorageDays")}
            />
            {errors.freeStorageDays && (
              <p className="mt-1 text-xs text-destructive">{errors.freeStorageDays.message}</p>
            )}
          </div>
          <div>
            <Label htmlFor="lcLatestShipmentDay">L/C latest shipment (Nov day 1–30)</Label>
            <Input
              id="lcLatestShipmentDay"
              type="number"
              min={1}
              max={30}
              className="mt-1 font-mono"
              {...register("lcLatestShipmentDay")}
            />
            {errors.lcLatestShipmentDay && (
              <p className="mt-1 text-xs text-destructive">{errors.lcLatestShipmentDay.message}</p>
            )}
          </div>
          {hasValidationErrors && (
            <p role="alert" className="rounded bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
              Fix the highlighted input values to recalculate the port forecast.
            </p>
          )}
        </form>

        <div className="flex flex-col items-center justify-center rounded-lg bg-ink-gradient p-6 text-center text-ink-foreground">
          <p className="font-mono text-xs uppercase text-accent">
            Demurrage probability{result ? ` · ${result.port}` : ""}
          </p>
          <p className={`font-display text-7xl font-semibold ${tone}`}>
            {hasValidationErrors ? "—" : result ? `${result.probability}%` : "…"}
          </p>
          <p className="mt-2 max-w-xs text-sm opacity-80">
            {hasValidationErrors
              ? "Waiting for valid forecast inputs."
              : (result?.advisory ?? "Calculating port forecast…")}
          </p>
          <Button asChild variant="secondary" className="mt-4">
            <Link href="/optimize">See cheapest fix</Link>
          </Button>
        </div>

        <div className="rounded-lg border bg-card p-5">
          <p className="font-display font-semibold">Timeline</p>
          {hasValidationErrors ? (
            <p className="mt-4 text-sm text-muted-foreground">
              Enter valid ETA, yard congestion, free storage, and L/C cutoff values to compute the port timeline.
            </p>
          ) : (
            <ol className="mt-4 space-y-4 border-l pl-4">
              {(result?.timeline ?? []).map((t) => (
                <li key={`${t.day}-${t.label}`} className="relative">
                  <span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full bg-accent" />
                  <p className="font-mono text-xs text-muted-foreground">
                    {formatTimelineDate(t.day, t.dateLabel)}
                  </p>
                  <p className="text-sm">{t.label}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>

      <div className="mt-6 rounded-lg border bg-card p-5">
        <p className="font-display font-semibold">Historical turnaround (days)</p>
        <div className="mt-4 h-64 w-full">
          {result && result.turnaround.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={result.turnaround} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" />
                <XAxis dataKey="week" interval={0} fontSize={12} stroke="#64748b" />
                <YAxis fontSize={12} width={32} domain={[0, 7]} stroke="#64748b" />
                <Tooltip />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="chattogram"
                  name="Chattogram"
                  stroke="#d97706"
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="mongla"
                  name="Mongla"
                  stroke="#0d9488"
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="dhaka"
                  name="Dhaka Airport"
                  stroke="#334155"
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center justify-center font-mono text-xs text-muted-foreground">
              Loading turnaround series…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
