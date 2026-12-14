import Link from "next/link";
import { ArrowRight, Bot, FileSearch, Gauge, Route as RouteIcon } from "lucide-react";
import { LandingNavBar } from "@/components/landing/LandingNavBar";
import { Button } from "@/components/ui/button";

const stats = [
  ["60–70%", "of L/C presentations rejected on first submission"],
  ["$75–150", "bank fee per discrepancy"],
  ["4 days", "free container storage at Chattogram"],
];

const steps = [
  { icon: FileSearch, t: "Upload", d: "Drop your MT700 L/C, invoice, packing list, B/L and certificate." },
  { icon: Bot, t: "Audit", d: "AI agents check every line against UCP 600 and 8-digit HS codes in under 60 seconds." },
  { icon: Gauge, t: "Forecast", d: "Predict the chance of missing free time or your L/C shipment date." },
  { icon: RouteIcon, t: "Optimize", d: "Get the cheapest fix: re-route, consolidate, or amend the L/C." },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-background">
      <section className="relative overflow-hidden bg-ink-gradient text-ink-foreground">
        <div className="absolute inset-0 grid-lines" />
        <div className="relative mx-auto max-w-6xl px-6 pb-24 pt-6">
          <LandingNavBar />

          <p className="mt-20 font-mono text-xs uppercase tracking-[0.25em] text-accent">
            Supply Chain Nexus · Industry 5.0
          </p>
          <h1 className="mt-4 max-w-4xl text-5xl font-semibold leading-[1.05] md:text-7xl">
            Catch the paperwork error before the cargo ships.
          </h1>
          <p className="mt-6 max-w-2xl text-lg opacity-80">
            AI agents audit export-import documents against your Letter of Credit and customs rules, and forecast port
            delays — so you avoid bank discrepancy fees and Chattogram demurrage.
          </p>

          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg" className="bg-accent text-accent-foreground shadow-signal hover:bg-accent/90">
              <Link href="/audit/new">
                Try a document audit <ArrowRight />
              </Link>
            </Button>
          </div>

          <div className="mt-20 grid gap-6 border-t border-ink-foreground/15 pt-8 md:grid-cols-3">
            {stats.map(([n, l]) => (
              <div key={n}>
                <p className="font-display text-4xl font-semibold text-accent">{n}</p>
                <p className="mt-1 text-sm opacity-75">{l}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="text-3xl font-semibold">How it works</h2>
        <div className="mt-8 grid gap-4 md:grid-cols-4">
          {steps.map((s, i) => (
            <div key={s.t} className="rounded-lg border bg-card p-5">
              <p className="font-mono text-xs text-muted-foreground">0{i + 1}</p>
              <s.icon className="mt-3 size-6 text-accent" />
              <p className="mt-3 font-display text-lg font-semibold">{s.t}</p>
              <p className="mt-1 text-sm text-muted-foreground">{s.d}</p>
            </div>
          ))}
        </div>

        <h2 className="mt-20 text-3xl font-semibold">Built for</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {[
            "Commercial & documentation officers at garment, textile, leather and pharma exporters",
            "C&F agents and freight forwarders at Chattogram, Mongla and Dhaka Airport",
            "Mid-market importers and supply chain teams managing cross-border suppliers",
          ].map((t) => (
            <p key={t} className="rounded-lg border-l-4 border-accent bg-card p-5 text-sm">
              {t}
            </p>
          ))}
        </div>
      </section>

      <footer className="border-t py-8 text-center text-sm text-muted-foreground">
        ClearPort AI · Trade Compliance &amp; Maritime Intelligence
      </footer>
    </div>
  );
}
