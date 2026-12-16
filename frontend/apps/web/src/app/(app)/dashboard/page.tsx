"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DashboardSummaryDto } from "@clearport/contracts";
import { ApiClientError, apiRequest } from "@/lib/api-client";
import { useSessionStore } from "@/stores/use-session-store";
import { WorkspaceAuthGate } from "@/components/auth/WorkspaceAuthGate";
import { PageHeader, RiskBadge } from "@/components/shared/RiskBadge";
import { Button } from "@/components/ui/button";

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export default function DashboardPage() {
  const { user, loaded: initialized } = useSessionStore();
  const [data, setData] = useState<DashboardSummaryDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);

  useEffect(() => {
    if (!initialized) return;
    if (!user) {
      setNeedsAuth(true);
      setData(null);
      return;
    }

    let active = true;
    setNeedsAuth(false);
    apiRequest<DashboardSummaryDto>("/dashboard/summary")
      .then((res) => {
        if (active) {
          setError(null);
          setData(res);
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiClientError && err.status === 401) {
          setNeedsAuth(true);
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load dashboard.");
      });
    return () => {
      active = false;
    };
  }, [user, initialized]);

  if (!initialized) {
    return <div className="font-mono text-sm text-muted-foreground">Loading maritime control room…</div>;
  }

  if (needsAuth) {
    return (
      <WorkspaceAuthGate
        title="Operations Control Room"
        description="Sign in to view your organization's live shipments, UCP 600 audit metrics, and port turnaround telemetry — or launch the 1-click demo workspace."
      />
    );
  }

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

  const greetingName = data.userGreetingName && data.userGreetingName !== "there" ? data.userGreetingName : null;

  return (
    <div>
      <PageHeader
        kicker={data.organizationName}
        title={greetingName ? `${getTimeGreeting()}, ${greetingName}` : "Operations Control Room"}
      >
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
                  <th key={h} className="whitespace-nowrap px-4 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.shipments.map((s) => {
                const isPendingAudit = s.docsSummary.toLowerCase().includes("pending");
                const targetHref = isPendingAudit
                  ? `/audit/new?shipment=${encodeURIComponent(s.id)}`
                  : `/audit/${encodeURIComponent(s.id)}`;
                return (
                  <tr key={s.id} className="border-t hover:bg-muted/50">
                    <td className="whitespace-nowrap px-4 py-3 font-mono">
                      <Link href={targetHref} className="underline-offset-4 hover:underline">
                        {s.id}
                      </Link>
                    </td>
                    <td className="px-4 py-3">{s.buyer}</td>
                    <td className="whitespace-nowrap px-4 py-3">{s.port}</td>
                    <td className="whitespace-nowrap px-4 py-3">{s.eta}</td>
                    <td className="whitespace-nowrap px-4 py-3">{s.docsSummary}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <RiskBadge risk={s.risk} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="rounded-lg border bg-card p-4">
          <p className="font-display font-semibold">Chattogram turnaround</p>
          <p className="text-xs text-muted-foreground">Avg days from berth to gate-out</p>
          <div className="mt-4 h-48">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.turnaround} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <XAxis
                  dataKey="week"
                  interval={0}
                  fontSize={11}
                  stroke="#64748b"
                />
                <YAxis fontSize={11} stroke="#64748b" width={24} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="chattogram"
                  stroke="#d97706"
                  fill="#d97706"
                  fillOpacity={0.2}
                  isAnimationActive={false}
                />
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
