"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { CheckCircle2, Copy, Download } from "lucide-react";
import { toast } from "sonner";
import type { AuditResultDto } from "@clearport/contracts";
import { apiRequest } from "@/lib/api-client";
import { PageHeader, RiskBadge } from "@/components/shared/RiskBadge";
import { useAssistantStore } from "@/stores/use-assistant-store";
import { useSessionStore } from "@/stores/use-session-store";
import { Button } from "@/components/ui/button";

export default function AuditResultPage() {
  const params = useParams<{ id: string }>();
  const id = params.id ?? "SHP-2411";
  const [audit, setAudit] = useState<AuditResultDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const openAssistant = useAssistantStore((s) => s.open);
  const user = useSessionStore((s) => s.user);

  useEffect(() => {
    let active = true;
    apiRequest<{ audit: AuditResultDto }>(`/audits/${encodeURIComponent(id)}`)
      .then((res) => {
        if (active) setAudit(res.audit);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load audit.");
      });
    return () => {
      active = false;
    };
  }, [id]);

  const applyDraft = async () => {
    if (!audit) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ audit: AuditResultDto }>(`/audits/${audit.id}/corrected-draft`, {
        method: "POST",
      });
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
      const res = await apiRequest<{ audit: AuditResultDto }>(`/audits/${audit.id}/approve`, {
        method: "POST",
        body: JSON.stringify({ approvalNote: "Approved corrected wording against MT700 Field 45A" }),
      });
      setAudit(res.audit);
      toast.success("Human approval recorded in organization audit log.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sign in as operator/admin to approve.");
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-6 text-sm text-destructive">{error}</div>;
  }
  if (!audit) {
    return <div className="font-mono text-sm text-muted-foreground">Loading audit {id}…</div>;
  }

  const openDiscrepancies = audit.discrepancies.filter((d) => !d.resolved);
  const highCount = openDiscrepancies.filter((d) => d.severity === "high").length;
  const estDelayDays = highCount > 0 ? Math.min(7, highCount * 2) : openDiscrepancies.length > 0 ? 1 : 0;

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
                prefillPrompt: `Review the UCP 600 discrepancies on ${audit.shipmentId} (${audit.product}) and rewrite Invoice Field 45A.`,
              })
            }
          >
            Ask L/C Auditor
          </Button>
          <Button
            type="button"
            onClick={() => {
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
                    `${idx + 1}. [${d.severity.toUpperCase()}] ${d.rule} (${d.field}) — Found: ${d.found} | Expected: ${d.expected} | Fix: ${d.fix}`,
                ),
              ].join("\n");
              const blob = new Blob([lines], { type: "text/plain;charset=utf-8" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `${audit.shipmentId}-audit-packet.txt`;
              a.click();
              URL.revokeObjectURL(url);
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
            {audit.correctedDraftApplied ? "Corrected Invoice Draft (Ready)" : "Invoice description"}
          </p>
          {audit.correctedDraftApplied ? (
            <div className="mt-2 rounded border border-success/30 bg-success/10 p-3 font-mono text-sm">
              <p>{audit.correctedInvoiceDescription}</p>
            </div>
          ) : (
            <p className="mt-2 rounded bg-destructive/10 p-2 font-mono text-sm">
              <s>{audit.invoiceDescription}</s>
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              type="button"
              variant={audit.correctedDraftApplied ? "outline" : "default"}
              onClick={() => void applyDraft()}
              disabled={busy || audit.correctedDraftApplied}
            >
              {audit.correctedDraftApplied ? "Corrected draft ready" : "Generate corrected draft"}
            </Button>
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
                    a.click();
                    URL.revokeObjectURL(url);
                    toast.success(`Downloaded ${audit.shipmentId}-corrected-invoice-draft.txt`);
                  }}
                >
                  <Download className="mr-1.5 size-3.5" /> Download draft
                </Button>
              </>
            )}
            {audit.correctedDraftApplied && !audit.humanApproved && (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => void approveDraft()}
                title={user ? "Record human approval" : "Sign in to record human approval"}
              >
                Approve draft (HITL)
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
                : `Minor discrepancies flagged — review before submission. Estimated fees avoided: $${audit.estimatedFeesAvoidedUsd} + ${estDelayDays} day of delay.`}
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
            {audit.hsCodes.map((h) => (
              <tr key={h.item} className="border-t">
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
    </div>
  );
}
