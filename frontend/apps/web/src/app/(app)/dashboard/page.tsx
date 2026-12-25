"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DashboardSummaryDto } from "@clearport/contracts";
import { ApiClientError, apiRequest } from "@/lib/api-client";
import { useLocaleStore } from "@/stores/use-locale-store";
import { useSessionStore } from "@/stores/use-session-store";
import { WorkspaceAuthGate } from "@/components/auth/WorkspaceAuthGate";
import { PageHeader, RiskBadge } from "@/components/shared/RiskBadge";
import { Button } from "@/components/ui/button";

function getTimeGreeting(locale: "en" | "bn"): string {
  const hour = new Date().getHours();
  if (locale === "bn") {
    if (hour < 12) return "সুপ্রভাত";
    if (hour < 18) return "শুভ অপরাহ্ণ";
    return "শুভ সন্ধ্যা";
  }
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

const KPI_BN_LABELS: Record<string, string> = {
  "Shipments at risk": "ঝুঁকিপূর্ণ শিপমেন্ট",
  "Discrepancies caught": "শনাক্তকৃত ডিসক্রিপেন্সি",
  "Fees & demurrage saved": "সাশ্রয়কৃত ফি ও ডেমারেজ",
  "Avg audit time": "গড় অডিট সময়",
};

export default function DashboardPage() {
  const { user, loaded: initialized } = useSessionStore();
  const locale = useLocaleStore((s) => s.locale);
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
        title={
          greetingName
            ? `${getTimeGreeting(locale)}, ${greetingName}`
            : locale === "bn"
              ? "অপারেশনস কন্ট্রোল রুম"
              : "Operations Control Room"
        }
      >
        <Button asChild>
          <Link href="/audit/new">{locale === "bn" ? "নতুন অডিট শুরু করুন" : "Start new audit"}</Link>
        </Button>
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {data.kpis.map((k) => (
          <div key={k.label} className="rounded-lg border bg-card p-5">
            <p className="text-sm text-muted-foreground">
              {locale === "bn" ? (KPI_BN_LABELS[k.label] ?? k.label) : k.label}
            </p>
            <p className="mt-2 font-display text-3xl font-semibold">{k.value}</p>
            <p className="mt-1 font-mono text-xs text-muted-foreground">{k.sub}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="overflow-x-auto rounded-lg border bg-card lg:col-span-2">
          <div className="border-b p-4 font-display font-semibold">
            {locale === "bn" ? "সক্রিয় শিপমেন্ট" : "Active shipments"}
          </div>
          {data.shipments.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium">
                {locale === "bn"
                  ? "এখনো কোনো শিপমেন্ট বা অডিট যোগ করা হয়নি।"
                  : "No active shipments in your workspace yet."}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {locale === "bn"
                  ? "আপনার প্রথম এল/সি ও ইনভয়েস প্যাকেট আপলোড করুন অথবা নতুন শিপমেন্ট তৈরি করুন।"
                  : "Upload your first SWIFT MT700 L/C & invoice packet to run an AI compliance audit, or add a shipment manually."}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button asChild size="sm">
                  <Link href="/audit/new">
                    {locale === "bn" ? "প্রথম ডকুমেন্ট অডিট" : "Start first document audit"}
                  </Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link href="/shipments">
                    {locale === "bn" ? "শিপমেন্ট যোগ করুন" : "Create shipment"}
                  </Link>
                </Button>
              </div>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  {(locale === "bn"
                    ? ["শিপমেন্ট", "ক্রেতা", "বন্দর", "ETA", "ডকুমেন্ট", "ঝুঁকি"]
                    : ["Shipment", "Buyer", "Port", "ETA", "Documents", "Risk"]
                  ).map((h) => (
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
          )}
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
