"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Anchor, Languages } from "lucide-react";
import { useLocaleStore } from "@/stores/use-locale-store";
import { useSessionStore } from "@/stores/use-session-store";
import { useSidebarStore } from "@/stores/use-sidebar-store";
import { Button } from "@/components/ui/button";

export function LandingNavBar() {
  const isOpen = useSidebarStore((s) => s.isOpen);
  const user = useSessionStore((s) => s.user);
  const { locale, hydrate, toggleLocale } = useLocaleStore();

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  return (
    <nav className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        {!isOpen && (
          <span className="flex items-center gap-2 font-display text-lg font-semibold">
            <Anchor className="size-5 text-accent" /> ClearPort AI
          </span>
        )}
      </div>

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={toggleLocale}
          aria-label="Toggle language"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-ink-foreground/25 bg-ink-foreground/10 px-2.5 font-mono text-xs text-ink-foreground transition-colors hover:border-accent"
        >
          <Languages className="size-3.5 text-accent" />
          <span>{locale === "en" ? "বাংলা" : "English"}</span>
        </button>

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
            <Link href="/login">{locale === "bn" ? "লগইন / সাইন আপ" : "Login / Sign up"}</Link>
          </Button>
        )}
      </div>
    </nav>
  );
}
