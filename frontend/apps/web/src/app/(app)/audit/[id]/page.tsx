"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, CheckCircle2, Copy, Download, FileSearch, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import type { AuditResultDto } from "@clearport/contracts";
import { ApiClientError, apiRequest } from "@/lib/api-client";
import { WorkspaceAuthGate } from "@/components/auth/WorkspaceAuthGate";
import { PageHeader, RiskBadge } from "@/components/shared/RiskBadge";
import { useAssistantStore } from "@/stores/use-assistant-store";
import { useSessionStore } from "@/stores/use-session-store";
import { Button } from "@/components/ui/button";

export default function AuditResultPage() {
  const params = useParams<{ id: string }>();
  const id = params.id ?? "SHP-2411";
  const [audit, setAudit] = useState<AuditResultDto | null>(null);
  const [notFoundYet, setNotFoundYet] = useState(false);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const openAssistant = useAssistantStore((s) => s.open);
  const { user, loaded: initialized } = useSessionStore();

  useEffect(() => {
    if (!initialized) return;
    if (!user) {
      setNeedsAuth(true);
      return;
    }
    let active = true;
    setNeedsAuth(false);
    setNotFoundYet(false);
    setError(null);

    apiRequest<{ audit: AuditResultDto }>(`/audits/${encodeURIComponent(id)}`)
      .then((res) => {
        if (active) setAudit(res.audit);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiClientError && err.status === 401) {
          setNeedsAuth(true);
          return;
        }
        if (err instanceof ApiClientError && err.status === 404) {
          setNotFoundYet(true);
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load audit.");
      });
    return () => {
      active = false;
    };
  }, [id, user, initialized]);

  const applyDraft = async () => {
    if (!audit) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ audit: AuditResultDto }>(
        `/audits/${encodeURIComponent(audit.id)}/corrected-draft`,
        { method: "POST" },
      );
      setAudit(res.audit);
      toast.success("Corrected Field 45A invoice draft generated.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not generate draft.");
    } finally {
      setBusy(false);
    }
  };

  const approveDraft = async () => {
    if (!audit) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ audit: AuditResultDto }>(
        `/audits/${encodeURIComponent(audit.id)}/approve`,
        {
          method: "POST",
          body: JSON.stringify({ approvalNote: "Approved corrected wording against MT700 Field 45A" }),
        },
      );
      setAudit(res.audit);
      toast.success("Human approval recorded in organization audit log.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sign in as operator/admin to approve.");
    } finally {
      setBusy(false);
    }
  };

  if (!initialized) {
    return <div className="font-mono text-sm text-muted-foreground">Loading audit {id}…</div>;
  }

  if (needsAuth) {
    return (
      <WorkspaceAuthGate
        title={`Sign in to view audit ${id}`}
        description="Compliance audit records and L/C documents are isolated per organization."
      />
    );
  }

  if (notFoundYet) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border bg-card p-8 shadow-sm">
        <div className="mb-4 inline-flex size-10 items-center justify-center rounded-lg bg-accent/15 text-accent">
          <FileSearch className="size-5" />
        </div>
        <h1 className="font-display text-2xl font-semibold">No document audit yet for {id}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This shipment hasn&apos;t been audited against UCP 600 and Bangladesh NBR HS codes yet. Upload its L/C and invoice packet to run an AI compliance check.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild>
            <Link href={`/audit/new?shipment=${encodeURIComponent(id)}`}>
              Start Document Audit for {id}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/shipments">
              <ArrowLeft className="mr-1.5 size-4" /> Back to Shipments
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-6 text-sm text-destructive">
        {error}
      </div>
    );
  }

  if (!audit) {
    return <div className="font-mono text-sm text-muted-foreground">Loading audit {id}…</div>;
  }

  const openDiscrepancies = audit.discrepancies.filter((d) => !d.resolved);
  const highCount = openDiscrepancies.filter((d) => d.severity === "high").length;
  const estDelayDays = highCount > 0 ? Math.min(7, highCount * 2) : openDiscrepancies.length > 0 ? 1 : 0;
  const invoiceMatchesLc =
    audit.lcField45A.trim().toLowerCase() === audit.invoiceDescription.trim().toLowerCase();

  return (
    <div>
      <PageHeader kicker={`${audit.shipmentId} · ${audit.buyer}`} title="Audit results">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              openAssistant({
                agentId: "lc-auditor",
                shipmentId: audit.shipmentId,
                context: `${audit.shipmentId} · ${audit.buyer}`,
                prefillPrompt: `Review the UCP 600 discrepancies on ${audit.shipmentId} (${audit.product}) and verify the corrected Invoice Field 45A wording.`,
              })
            }
          >
            Ask L/C Auditor
          </Button>
          <Button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const lines = [
                `ClearPort AI — Document Audit Packet`,
                `Shipment: ${audit.shipmentId} (${audit.buyer})`,
                `Product: ${audit.product}`,
                `Human Approved: ${audit.humanApproved ? "Yes" : "No"}`,
                ``,
                `L/C Field 45A:`,
                audit.lcField45A,
                ``,
                `Corrected Invoice Description:`,
                audit.correctedInvoiceDescription,
                ``,
                `Discrepancies (${audit.discrepancies.length}):`,
                ...audit.discrepancies.map(
                  (d, idx) =>
                    `${idx + 1}. [${d.severity.toUpperCase()}${d.resolved ? " / RESOLVED" : ""}] ${d.rule} (${d.field}) — Found: ${d.found} | Expected: ${d.expected} | Fix: ${d.fix}`,
                ),
              ].join("\n");
              const blob = new Blob([lines], { type: "text/plain;charset=utf-8" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `${audit.shipmentId}-audit-packet.txt`;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              setTimeout(() => URL.revokeObjectURL(url), 500);
              toast.success(`Downloaded ${audit.shipmentId}-audit-packet.txt`);
            }}
          >
            Export packet
          </Button>
        </div>
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-lg border bg-card p-5">
          <p className="font-mono text-xs uppercase text-muted-foreground">L/C Field 45A — Goods</p>
          <p className="mt-2 font-mono text-sm">{audit.lcField45A}</p>
          <p className="mt-5 font-mono text-xs uppercase text-muted-foreground">
            {audit.correctedDraftApplied
              ? "Corrected Invoice Draft (Ready)"
              : invoiceMatchesLc
                ? "Invoice description (Matches L/C Field 45A)"
                : "Invoice description"}
          </p>
          {audit.correctedDraftApplied ? (
            <div className="mt-2 rounded border border-success/30 bg-success/10 p-3 font-mono text-sm">
              <p>{audit.correctedInvoiceDescription}</p>
            </div>
          ) : invoiceMatchesLc ? (
            <div className="mt-2 rounded border border-success/30 bg-success/10 p-3 font-mono text-sm">
              <p>{audit.invoiceDescription}</p>
            </div>
          ) : (
            <p className="mt-2 rounded bg-destructive/10 p-2 font-mono text-sm">
              <s>{audit.invoiceDescription}</s>
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {!invoiceMatchesLc && (
              <Button
                type="button"
                variant={audit.correctedDraftApplied ? "outline" : "default"}
                onClick={() => void applyDraft()}
                disabled={busy || audit.correctedDraftApplied}
              >
                {audit.correctedDraftApplied ? "Corrected draft ready" : "Generate corrected draft"}
              </Button>
            )}
            {audit.correctedDraftApplied && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard.writeText(audit.correctedInvoiceDescription);
                    toast.success("Corrected draft copied to clipboard.");
                  }}
                >
                  <Copy className="mr-1.5 size-3.5" /> Copy draft
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const content = [
                      `CORRECTED COMMERCIAL INVOICE DRAFT`,
                      `Shipment: ${audit.shipmentId} · Buyer: ${audit.buyer}`,
                      `Generated by ClearPort AI (${new Date().toISOString()})`,
                      ``,
                      `L/C Field 45A Reference:`,
                      audit.lcField45A,
                      ``,
                      `Corrected Invoice Description (UCP 600 Art. 18(c) Compliant):`,
                      audit.correctedInvoiceDescription,
                    ].join("\n");
                    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `${audit.shipmentId}-corrected-invoice-draft.txt`;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    setTimeout(() => URL.revokeObjectURL(url), 500);
                    toast.success(`Downloaded ${audit.shipmentId}-corrected-invoice-draft.txt`);
                  }}
                >
                  <Download className="mr-1.5 size-3.5" /> Download draft
                </Button>
              </>
            )}
            {(audit.correctedDraftApplied || invoiceMatchesLc) && !audit.humanApproved && (
              <Button
                type="button"
                variant={invoiceMatchesLc ? "default" : "secondary"}
                disabled={busy}
                onClick={() => void approveDraft()}
                title={user ? "Record human approval" : "Sign in to record human approval"}
              >
                {invoiceMatchesLc ? "Approve packet (HITL)" : "Approve draft (HITL)"}
              </Button>
            )}
            {audit.humanApproved && (
              <span className="inline-flex items-center gap-1.5 rounded-md bg-success/15 px-3 py-1.5 font-mono text-xs text-success">
                <CheckCircle2 className="size-3.5" /> Human Approved
              </span>
            )}
          </div>
        </div>

        <div className="rounded-lg bg-ink-gradient p-5 text-ink-foreground">
          <p className="font-mono text-xs uppercase text-accent">Verdict</p>
          <p className="mt-2 font-display text-4xl font-semibold">
            {openDiscrepancies.length === 0
              ? "Clean packet"
              : `${openDiscrepancies.length} discrepanc${openDiscrepancies.length === 1 ? "y" : "ies"}`}
          </p>
          <p className="mt-2 text-sm opacity-80">
            {openDiscrepancies.length === 0
              ? "No unresolved UCP 600 discrepancies. Ready for bank presentation."
              : highCount > 0
                ? `Bank would likely refuse this presentation. Estimated fees avoided: $${audit.estimatedFeesAvoidedUsd} + ${estDelayDays} day${estDelayDays === 1 ? "" : "s"} of payment delay.`
                : `Minor discrepancies flagged — review before submission. Estimated fees avoided: $${audit.estimatedFeesAvoidedUsd} + ${estDelayDays} day${estDelayDays === 1 ? "" : "s"} of delay.`}
          </p>
          <p className="mt-4 font-mono text-xs opacity-70">
            Audited in {audit.auditDurationSeconds} seconds · UCP 600 · NBR tariff 2026-27
          </p>
        </div>
      </div>

      <h2 className="mb-3 mt-8 text-xl font-semibold">Discrepancies</h2>
      <div className="space-y-3">
        {openDiscrepancies.map((d) => (
          <div key={d.id} className="grid gap-3 rounded-lg border bg-card p-4 md:grid-cols-[130px_1fr_1fr]">
            <div>
              <RiskBadge risk={d.severity} />
              <p className="mt-2 font-mono text-xs text-muted-foreground">{d.rule}</p>
            </div>
            <div>
              <p className="text-sm font-medium">
                {d.document} · {d.field}
              </p>
              <p className="font-mono text-sm text-destructive">{d.found}</p>
              <p className="font-mono text-sm text-muted-foreground">Expected: {d.expected}</p>
            </div>
            <p className="text-sm">{d.fix}</p>
          </div>
        ))}
        {openDiscrepancies.length === 0 && (
          <p className="rounded-lg border bg-card p-4 text-sm text-success">All discrepancies resolved.</p>
        )}
      </div>

      <h2 className="mb-3 mt-8 text-xl font-semibold">HS code check</h2>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr>
              {["Item", "Declared", "Suggested", "Status", "Ruling"].map((h) => (
                <th key={h} className="px-4 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {audit.hsCodes.map((h, idx) => (
              <tr key={`${h.item}-${idx}`} className="border-t">
                <td className="px-4 py-3">{h.item}</td>
                <td className="px-4 py-3 font-mono">{h.declared}</td>
                <td className="px-4 py-3 font-mono">{h.suggested}</td>
                <td className="px-4 py-3">
                  <RiskBadge risk={h.status === "OK" ? "low" : "high"} label={h.status} />
                </td>
                <td className="px-4 py-3 text-muted-foreground">{h.ruling}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="mt-8 rounded-lg border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-5 text-accent" />
            <h2 className="font-display text-lg font-semibold">
              AI Explainability, Citations &amp; Compliance Guardrails
            </h2>
          </div>
          <span className="rounded-full bg-accent/15 px-2.5 py-0.5 font-mono text-xs text-accent">
            Hybrid LLM + Deterministic Rule Engine
          </span>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <div className="rounded-md border bg-muted/30 p-3.5 text-xs">
            <p className="font-mono font-semibold uppercase text-muted-foreground">Authoritative Rules Cited</p>
            <ul className="mt-2 space-y-1 text-foreground">
              {Array.from(
                new Set([
                  ...audit.discrepancies.map((d) => d.rule),
                  ...audit.hsCodes.map((h) => h.ruling.split("—")[0]?.trim() || "Bangladesh Customs Tariff 2026-27"),
                ]),
              )
                .slice(0, 6)
                .map((rule) => (
                  <li key={rule} className="font-mono">
                    · {rule}
                  </li>
                ))}
            </ul>
          </div>
          <div className="rounded-md border bg-muted/30 p-3.5 text-xs">
            <p className="font-mono font-semibold uppercase text-muted-foreground">Active Safety Guardrails</p>
            <ul className="mt-2 space-y-1 text-foreground">
              <li>· Anti-fraud lock: B/L backdating recommendations blocked</li>
              <li>· Citation validator: UCP 600 Art. 28 restricted to insurance</li>
              <li>· Cross-document arithmetic: Packing List vs. B/L weight verified</li>
            </ul>
          </div>
          <div className="rounded-md border bg-muted/30 p-3.5 text-xs">
            <p className="font-mono font-semibold uppercase text-muted-foreground">Governance &amp; Sign-Off</p>
            <ul className="mt-2 space-y-1 text-foreground">
              <li>· Tenant-scoped RAG isolation (no cross-org leakage)</li>
              <li>· Human-in-the-loop (HITL): {audit.humanApproved ? "Approved & logged" : "Pending officer sign-off"}</li>
              <li>· Full decision trail persisted to organization Audit Logs</li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
