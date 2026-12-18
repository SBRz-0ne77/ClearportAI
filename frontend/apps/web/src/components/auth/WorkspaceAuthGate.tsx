"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2, Lock, Sparkles } from "lucide-react";
import { toast } from "sonner";
import type { SessionUser } from "@clearport/contracts";
import { apiRequest } from "@/lib/api-client";
import { useSessionStore } from "@/stores/use-session-store";
import { Button } from "@/components/ui/button";

export function WorkspaceAuthGate({
  title = "Sign in to access your trade workspace",
  description = "Tenant shipments, L/C document audits, and organization analytics are protected by session authentication.",
}: {
  title?: string;
  description?: string;
}) {
  const setUser = useSessionStore((s) => s.setUser);
  const [loadingDemo, setLoadingDemo] = useState(false);

  const launchDemo = async () => {
    setLoadingDemo(true);
    try {
      const { user } = await apiRequest<{ user: SessionUser }>("/auth/demo-login", {
        method: "POST",
      });
      setUser(user);
      toast.success(`Signed in as ${user.name} (${user.organizationName})`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start demo session.");
    } finally {
      setLoadingDemo(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl rounded-xl border bg-card p-8 shadow-sm">
      <div className="mb-4 inline-flex size-10 items-center justify-center rounded-lg bg-accent/15 text-accent">
        <Lock className="size-5" />
      </div>
      <h1 className="font-display text-2xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{description}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Button type="button" onClick={() => void launchDemo()} disabled={loadingDemo}>
          {loadingDemo ? (
            <Loader2 className="mr-2 size-4 animate-spin" />
          ) : (
            <Sparkles className="mr-2 size-4" />
          )}
          {loadingDemo ? "Starting demo workspace…" : "One-click demo workspace"}
        </Button>
        <Button asChild variant="outline">
          <Link href="/login">Sign in with work email</Link>
        </Button>
        <Button asChild variant="ghost">
          <Link href="/register">Create workspace</Link>
        </Button>
      </div>
    </div>
  );
}
