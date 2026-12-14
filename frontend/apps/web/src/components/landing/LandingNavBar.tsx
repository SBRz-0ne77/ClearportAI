"use client";

import Link from "next/link";
import { Anchor } from "lucide-react";
import { useSessionStore } from "@/stores/use-session-store";
import { useSidebarStore } from "@/stores/use-sidebar-store";
import { Button } from "@/components/ui/button";

export function LandingNavBar() {
  const isOpen = useSidebarStore((s) => s.isOpen);
  const user = useSessionStore((s) => s.user);

  return (
    <nav className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        {!isOpen && (
          <span className="flex items-center gap-2 font-display text-lg font-semibold">
            <Anchor className="size-5 text-accent" /> ClearPort AI
          </span>
        )}
      </div>

      {user ? (
        <Link
          href="/settings"
          className="flex items-center gap-2 rounded-full border border-ink-foreground/20 bg-ink-foreground/10 px-3 py-1 text-xs text-ink-foreground hover:border-accent"
        >
          <span className="font-semibold text-accent">{user.initials}</span>
          <span>{user.organizationName}</span>
        </Link>
      ) : (
        <Button asChild variant="secondary" size="sm">
          <Link href="/login">Login / Sign up</Link>
        </Button>
      )}
    </nav>
  );
}
