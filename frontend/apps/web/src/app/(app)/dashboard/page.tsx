"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DashboardSummaryDto } from "@clearport/contracts";
import { apiRequest } from "@/lib/api-client";
import { useSessionStore } from "@/stores/use-session-store";
import { PageHeader, RiskBadge } from "@/components/shared/RiskBadge";
import { Button } from "@/components/ui/button";

export default function DashboardPage() {
  const userId = useSessionStore((s) => s.user?.id);
  const [data, setData] = useState<DashboardSummaryDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<DashboardSummaryDto>("/dashboard/summary")
      .then((res) => {
        if (active) {
          setError(null);
          setData(res);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load dashboard.");
      });
    return () => {
      active = false;
    };
  }, [userId]);

  if (error) {
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-6 text-sm text-destructive">
        Could not load dashboard: {error}
      </div>
    );
  }

  if (!data) {
    return <div className="font-mono text-sm text-muted-foreground">Loading maritime control room…</div>;
  }

  return (
    <div>
      <PageHeader kicker="Overview" title={`Good afternoon, ${data.userGreetingName}`}>
        <Button asChild>
          <Link href="/audit/new">Start new audit</Link>
        </Button>
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {data.kpis.map((k) => (
          <div key={k.label} className="rounded-lg border bg-card p-5">
            <p className="text-sm text-muted-foreground">{k.label}</p>
            <p className="mt-2 font-display text-3xl font-semibold">{k.value}</p>
            <p className="mt-1 font-mono text-xs text-muted-foreground">{k.sub}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="overflow-x-auto rounded-lg border bg-card lg:col-span-2">
          <div className="border-b p-4 font-display font-semibold">Active shipments</div>
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                {["Shipment", "Buyer", "Port", "ETA", "Documents", "Risk"].map((h) => (
                  <th key={h} className="px-4 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.shipments.map((s) => (
                <tr key={s.id} className="border-t hover:bg-muted/50">
                  <td className="px-4 py-3 font-mono">
                    <Link href={`/audit/${s.id}`} className="underline-offset-4 hover:underline">
                      {s.id}
                    </Link>
                  </td>
                  <td className="px-4 py-3">{s.buyer}</td>
                  <td className="px-4 py-3">{s.port}</td>
                  <td className="px-4 py-3">{s.eta}</td>
                  <td className="px-4 py-3">{s.docsSummary}</td>
                  <td className="px-4 py-3">
                    <RiskBadge risk={s.risk} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rounded-lg border bg-card p-4">
          <p className="font-display font-semibold">Chattogram turnaround</p>
          <p className="text-xs text-muted-foreground">Avg days from berth to gate-out</p>
          <div className="mt-4 h-48">
            <ResponsiveContainer>
              <AreaChart data={data.turnaround}>
                <XAxis dataKey="week" fontSize={11} stroke="var(--muted-foreground)" />
                <YAxis fontSize={11} stroke="var(--muted-foreground)" width={24} />
                <Tooltip />
                <Area dataKey="chattogram" stroke="var(--chart-1)" fill="var(--chart-1)" fillOpacity={0.2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-sm">
            Up <span className="font-semibold text-destructive">68%</span> in 6 weeks — free time is at risk.
          </p>
        </div>
      </div>
    </div>
  );
}
