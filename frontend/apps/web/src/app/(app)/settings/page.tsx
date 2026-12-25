"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Database, ShieldCheck } from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { inviteMemberSchema, type AuditLogDto, type InviteMemberInput } from "@clearport/contracts";
import { apiRequest } from "@/lib/api-client";
import { PageHeader } from "@/components/shared/RiskBadge";
import { useSessionStore } from "@/stores/use-session-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface OrgPayload {
  organization: { id: string; name: string };
  members: { id: string; name: string; email: string; role: string }[];
  quotas: { aiRequestsPerMinute: number; maxDocumentSizeMb: number };
}

interface RagStatusPayload {
  backend: string;
  embeddingDimension: number;
  indexedChunks: number;
  indexedDocuments: number;
  hsTariffRules: number;
  referenceKnowledgeChunks: number;
}

export default function SettingsPage() {
  const { user, logout } = useSessionStore();
  const [orgData, setOrgData] = useState<OrgPayload | null>(null);
  const [ragStatus, setRagStatus] = useState<RagStatusPayload | null>(null);
  const [logs, setLogs] = useState<AuditLogDto[]>([]);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<InviteMemberInput>({
    resolver: zodResolver(inviteMemberSchema),
    defaultValues: { email: "", role: "operator" },
  });

  useEffect(() => {
    if (!user) return;
    apiRequest<OrgPayload>("/organizations/current").then(setOrgData).catch(() => undefined);
    apiRequest<RagStatusPayload>("/ai/rag/status").then(setRagStatus).catch(() => undefined);
    if (user.role === "owner" || user.role === "admin") {
      apiRequest<{ logs: AuditLogDto[] }>("/audit-logs")
        .then((res) => setLogs(res.logs))
        .catch(() => undefined);
    }
  }, [user]);

  const onInvite = async (values: InviteMemberInput) => {
    try {
      const res = await apiRequest<{ member: { id: string; name: string; email: string; role: string } }>(
        "/organizations/members/invite",
        { method: "POST", body: JSON.stringify(values) },
      );
      setOrgData((prev) => (prev ? { ...prev, members: [...prev.members, res.member] } : prev));
      toast.success(`Invited ${res.member.email} as ${res.member.role}`);
      reset();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not invite member.");
    }
  };

  if (!user) {
    return (
      <div className="max-w-lg rounded-lg border bg-card p-6">
        <h1 className="text-2xl font-semibold">Organization &amp; Security Settings</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Sign in to manage organization members, RBAC permissions, and audit trails.
        </p>
        <Button asChild className="mt-4">
          <Link href="/login">Sign in</Link>
        </Button>
      </div>
    );
  }

  return (
    <div>
      <PageHeader kicker={user.organizationName} title="Organization & Audit Logs">
        <Button type="button" variant="outline" onClick={() => void logout()}>
          Sign out
        </Button>
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-lg border bg-card p-5">
          <h2 className="font-display text-lg font-semibold">Team members (RBAC)</h2>
          <div className="mt-4 space-y-2">
            {(orgData?.members ?? []).map((m) => (
              <div key={m.id} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                <div>
                  <p className="font-medium">{m.name}</p>
                  <p className="font-mono text-xs text-muted-foreground">{m.email}</p>
                </div>
                <span className="rounded-full bg-secondary px-2.5 py-0.5 font-mono text-xs uppercase">{m.role}</span>
              </div>
            ))}
          </div>

          {(user.role === "owner" || user.role === "admin") && (
            <form onSubmit={handleSubmit(onInvite)} className="mt-5 space-y-3 border-t pt-4">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Invite member</p>
              <div className="grid gap-2 sm:grid-cols-[minmax(220px,1fr)_120px_auto]">
                <div>
                  <Label htmlFor="invite-email" className="sr-only">
                    Email
                  </Label>
                  <Input
                    id="invite-email"
                    type="email"
                    autoComplete="email"
                    placeholder="colleague@company.com"
                    {...register("email")}
                  />
                  {errors.email && <p className="mt-1 text-xs text-destructive">{errors.email.message}</p>}
                </div>
                <select
                  id="invite-role"
                  aria-label="Member role"
                  {...register("role")}
                  className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="operator">operator</option>
                  <option value="admin">admin</option>
                  <option value="viewer">viewer</option>
                </select>
                <Button type="submit" disabled={isSubmitting}>
                  Invite
                </Button>
              </div>
            </form>
          )}
        </div>

        <div className="rounded-lg border bg-card p-5">
          <h2 className="font-display text-lg font-semibold">Security &amp; AI audit trail</h2>
          <div className="mt-4 max-h-80 space-y-2 overflow-y-auto">
            {logs.map((l) => (
              <div key={l.id} className="rounded-md border px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-accent">{l.action}</span>
                  <span className="font-mono text-muted-foreground">
                    {formatDistanceToNow(new Date(l.createdAt), { addSuffix: true })}
                  </span>
                </div>
                <p className="mt-1 text-muted-foreground">
                  {l.actorEmail} · {l.resource}
                </p>
              </div>
            ))}
            {logs.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {user.role === "owner" || user.role === "admin"
                  ? "No audit events recorded yet."
                  : "Audit logs are visible to owner/admin roles."}
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="rounded-lg border bg-card p-5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-5 text-accent" />
            <h2 className="font-display text-lg font-semibold">
              Responsible AI &amp; Data Sovereignty
            </h2>
          </div>
          <ul className="mt-3 space-y-2 text-xs text-muted-foreground">
            <li>
              <strong className="text-foreground">Tenant Isolation (RLS):</strong> Every shipment, L/C PDF, and RAG vector chunk is scoped strictly to{" "}
              <span className="font-mono text-foreground">{user.organizationName}</span>.
            </li>
            <li>
              <strong className="text-foreground">Human-in-the-Loop Governance:</strong> AI drafts corrected Field 45A clauses, but an authorized officer must approve before bank submission.
            </li>
            <li>
              <strong className="text-foreground">Anti-Fraud &amp; Legal Guardrails:</strong> Deterministic post-checks block B/L backdating advice and verify UCP 600 citations before rendering.
            </li>
            <li>
              <strong className="text-foreground">Data Ownership &amp; Privacy:</strong> Uploaded trade packets are never used to train external foundation models; prompt-injection tags are stripped prior to inference.
            </li>
          </ul>
          {orgData?.quotas && (
            <div className="mt-4 flex flex-wrap gap-3 border-t pt-3 font-mono text-xs">
              <span className="rounded bg-muted px-2 py-1">
                AI Quota: {orgData.quotas.aiRequestsPerMinute} req/min
              </span>
              <span className="rounded bg-muted px-2 py-1">
                Max Upload: {orgData.quotas.maxDocumentSizeMb} MB/file
              </span>
            </div>
          )}
        </div>

        <div className="rounded-lg border bg-card p-5">
          <div className="flex items-center gap-2">
            <Database className="size-5 text-accent" />
            <h2 className="font-display text-lg font-semibold">RAG Knowledge Engine Status</h2>
          </div>
          {ragStatus ? (
            <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-md border bg-muted/30 p-3">
                <p className="text-muted-foreground">Reference Rules (UCP/NBR/EPB)</p>
                <p className="mt-1 font-display text-2xl font-semibold">
                  {ragStatus.referenceKnowledgeChunks}
                </p>
              </div>
              <div className="rounded-md border bg-muted/30 p-3">
                <p className="text-muted-foreground">Tenant Indexed Chunks</p>
                <p className="mt-1 font-display text-2xl font-semibold">
                  {ragStatus.indexedChunks}
                </p>
              </div>
              <div className="rounded-md border bg-muted/30 p-3">
                <p className="text-muted-foreground">Vector Dimension</p>
                <p className="mt-1 font-mono text-sm font-semibold">
                  {ragStatus.embeddingDimension}-dim
                </p>
              </div>
              <div className="rounded-md border bg-muted/30 p-3">
                <p className="text-muted-foreground">Vector Store Backend</p>
                <p className="mt-1 font-mono text-sm font-semibold">{ragStatus.backend}</p>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-xs text-muted-foreground">Loading vector index telemetry…</p>
          )}
        </div>
      </div>
    </div>
  );
}
