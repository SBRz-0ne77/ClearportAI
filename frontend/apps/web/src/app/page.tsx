"use client";

import Link from "next/link";
import { ArrowRight, Bot, FileSearch, Gauge, Route as RouteIcon, ShieldCheck } from "lucide-react";
import { LandingNavBar } from "@/components/landing/LandingNavBar";
import { Button } from "@/components/ui/button";
import { useLocaleStore } from "@/stores/use-locale-store";

const COPY = {
  en: {
    kicker: "Supply Chain Nexus · Industry 5.0 · Bangladesh & Global Trade",
    headline: "Catch the paperwork error before the cargo ships.",
    sub: "AI agents audit export-import documents against your Letter of Credit (UCP 600 / ISBP 821) and Bangladesh NBR 8-digit HS rules, and forecast port delays — so you avoid bank discrepancy fees and Chattogram demurrage.",
    ctaPrimary: "Try a document audit",
    ctaSecondary: "Open live dashboard",
    stats: [
      ["60–70%", "of L/C presentations rejected on first submission (ICC)"],
      ["$75–150", "bank fee per discrepancy + 2–5 days payment delay"],
      ["4 days", "free container storage at Chattogram Port"],
    ],
    howTitle: "How it works",
    steps: [
      { icon: FileSearch, t: "Upload", d: "Drop your MT700 L/C, invoice, packing list, B/L and certificate of origin." },
      { icon: Bot, t: "Audit", d: "AI + deterministic agents check every line against UCP 600 and 8-digit NBR HS codes in under 60 seconds." },
      { icon: Gauge, t: "Forecast", d: "Predict demurrage risk and L/C Field 44C cutoff breaches at Chattogram, Mongla & HSIA." },
      { icon: RouteIcon, t: "Optimize", d: "Compare ICD drayage, SWIFT MT707 amendment, port rerouting, or consolidation." },
    ],
    builtTitle: "Built for",
    builtFor: [
      "Commercial & documentation officers at garment, textile, leather and pharma exporters",
      "C&F agents and freight forwarders at Chattogram, Mongla and Dhaka Airport",
      "Mid-market importers and supply chain teams managing cross-border L/C compliance",
    ],
    trustBanner:
      "Responsible AI & Data Sovereignty: Tenant-isolated workspaces (PostgreSQL RLS), human-in-the-loop sign-off, source citations on every rule, and strict anti-fraud guardrails (B/L backdating blocked).",
    footer: "ClearPort AI · Trade Compliance & Maritime Intelligence · English & বাংলা",
  },
  bn: {
    kicker: "সাপ্লাই চেইন নেক্সাস · ইন্ডাস্ট্রি ৫.০ · বাংলাদেশ ও বিশ্ব বাণিজ্য",
    headline: "পণ্য জাহাজীকরণের আগেই কাগজপত্রের ভুল ধরুন।",
    sub: "ClearPort AI এজেন্টগুলো আপনার এল/সি (UCP 600 / ISBP 821) ও বাংলাদেশ NBR ৮-ডিজিট HS কোড অনুযায়ী রপ্তানি-আমদানি ডকুমেন্ট অডিট করে এবং চট্টগ্রাম বন্দরের ডেমারেজ ঝুঁকি পূর্বাভাস দেয়।",
    ctaPrimary: "ডকুমেন্ট অডিট শুরু করুন",
    ctaSecondary: "ড্যাশবোর্ড দেখুন",
    stats: [
      ["৬০–৭০%", "এল/সি ডকুমেন্ট প্রথম জমাদানেই ব্যাংক কর্তৃক বাতিল হয় (ICC)"],
      ["$৭৫–১৫০", "প্রতি ডিসক্রিপেন্সিতে ব্যাংক ফি ও ২–৫ দিন পেমেন্ট বিলম্ব"],
      ["৪ দিন", "চট্টগ্রাম বন্দরে ফ্রি কন্টেইনার স্টোরেজ সময়সীমা"],
    ],
    howTitle: "কিভাবে কাজ করে",
    steps: [
      { icon: FileSearch, t: "আপলোড", d: "SWIFT MT700 এল/সি, কমার্শিয়াল ইনভয়েস, প্যাকিং লিস্ট, বি/এল ও সার্টিফিকেট অফ অরিজিন আপলোড করুন।" },
      { icon: Bot, t: "এআই অডিট", d: "৬০ সেকেন্ডের কম সময়ে UCP 600 এবং NBR ৮-ডিজিট HS কোডের সাথে প্রতিটি লাইন যাচাই করে।" },
      { icon: Gauge, t: "বন্দর পূর্বাভাস", d: "চট্টগ্রাম, মোংলা ও ঢাকা বিমানবন্দরে ডেমারেজ ও Field 44C কাট-অফ ঝুঁকি অনুমান করে।" },
      { icon: RouteIcon, t: "খরচ অপ্টিমাইজ", d: "ICD ড্রেয়েজ, SWIFT MT707 অ্যামেন্ডমেন্ট ও বিকল্প বন্দর রুটের খরচ তুলনা করে।" },
    ],
    builtTitle: "যাদের জন্য তৈরি",
    builtFor: [
      "গার্মেন্টস, টেক্সটাইল, চামড়া ও ফার্মাসিউটিক্যালস রপ্তানিকারকদের কমার্শিয়াল ও ডকুমেন্টেশন টিম",
      "চট্টগ্রাম, মোংলা ও ঢাকা বিমানবন্দরের সিএন্ডএফ (C&F) এজেন্ট এবং ফ্রেইট ফরওয়ার্ডার",
      "আন্তর্জাতিক এল/সি ও সাপ্লাই চেইন পরিচালনাকারী আমদানিকারক ও কর্পোরেট প্রতিষ্ঠান",
    ],
    trustBanner:
      "দায়িত্বশীল এআই ও ডেটা সার্বভৌমত্ব: অর্গানাইজেশন-ভিত্তিক বিচ্ছিন্ন ডেটা (PostgreSQL RLS), প্রতিটি অডিটে মানুষের অনুমোদন (HITL), UCP/NBR সোর্স রেফারেন্স এবং B/L ব্যাকডেটিং প্রতিরোধী গার্ডরেইল।",
    footer: "ClearPort AI · ট্রেড কমপ্লায়েন্স ও মেরিটাইম ইন্টেলিজেন্স · বাংলা ও English",
  },
} as const;

export default function LandingPage() {
  const locale = useLocaleStore((s) => s.locale);
  const t = COPY[locale];

  return (
    <div className="min-h-screen bg-background">
      <section className="relative overflow-hidden bg-ink-gradient text-ink-foreground">
        <div className="absolute inset-0 grid-lines" />
        <div className="relative mx-auto max-w-6xl px-6 pb-24 pt-6">
          <LandingNavBar />

          <p className="mt-20 font-mono text-xs uppercase tracking-[0.22em] text-accent">
            {t.kicker}
          </p>
          <h1 className="mt-4 max-w-4xl text-5xl font-semibold leading-[1.08] md:text-7xl">
            {t.headline}
          </h1>
          <p className="mt-6 max-w-2xl text-lg opacity-80">{t.sub}</p>

          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg" className="bg-accent text-accent-foreground shadow-signal hover:bg-accent/90">
              <Link href="/audit/new">
                {t.ctaPrimary} <ArrowRight />
              </Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="outline"
              className="border-ink-foreground/30 bg-ink-foreground/5 text-ink-foreground hover:bg-ink-foreground/15"
            >
              <Link href="/dashboard">{t.ctaSecondary}</Link>
            </Button>
          </div>

          <div className="mt-20 grid gap-6 border-t border-ink-foreground/15 pt-8 md:grid-cols-3">
            {t.stats.map(([n, l]) => (
              <div key={n}>
                <p className="font-display text-4xl font-semibold text-accent">{n}</p>
                <p className="mt-1 text-sm opacity-75">{l}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="text-3xl font-semibold">{t.howTitle}</h2>
        <div className="mt-8 grid gap-4 md:grid-cols-4">
          {t.steps.map((s, i) => (
            <div key={s.t} className="rounded-lg border bg-card p-5">
              <p className="font-mono text-xs text-muted-foreground">0{i + 1}</p>
              <s.icon className="mt-3 size-6 text-accent" />
              <p className="mt-3 font-display text-lg font-semibold">{s.t}</p>
              <p className="mt-1 text-sm text-muted-foreground">{s.d}</p>
            </div>
          ))}
        </div>

        <h2 className="mt-20 text-3xl font-semibold">{t.builtTitle}</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {t.builtFor.map((item) => (
            <p key={item} className="rounded-lg border-l-4 border-accent bg-card p-5 text-sm">
              {item}
            </p>
          ))}
        </div>

        <div className="mt-12 flex items-start gap-3 rounded-lg border border-accent/30 bg-accent/5 p-5 text-sm">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-accent" />
          <p className="text-muted-foreground">{t.trustBanner}</p>
        </div>
      </section>

      <footer className="border-t py-8 text-center text-sm text-muted-foreground">
        {t.footer}
      </footer>
    </div>
  );
}
