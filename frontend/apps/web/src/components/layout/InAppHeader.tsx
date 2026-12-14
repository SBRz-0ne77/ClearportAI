"use client";

import { useState } from "react";
import Link from "next/link";
import { Moon, Sun } from "lucide-react";
import { useSessionStore } from "@/stores/use-session-store";
import { Button } from "@/components/ui/button";

export function InAppHeader() {
  const user = useSessionStore((s) => s.user);
  const [dark, setDark] = useState(false);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
  };

  return (
    <header className="flex items-center justify-between border-b bg-background/90 px-6 py-3 backdrop-blur">
      <p className="font-mono text-xs text-muted-foreground">
        Chattogram · yard 38,000 TEU · free time 4 days
      </p>

      <div className="flex items-center gap-3 text-sm">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          title="Toggle Light / Dark theme"
          aria-label="Toggle theme"
          className="size-8"
        >
          {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>
        {user ? (
          <Link href="/settings" className="flex items-center gap-2 hover:opacity-85">
            <span className="grid size-8 place-items-center rounded-full bg-primary font-semibold text-primary-foreground">
              {user.initials}
            </span>
            <span className="hidden sm:inline">{user.organizationName}</span>
          </Link>
        ) : (
          <div className="flex items-center gap-2">
            <Button asChild variant="ghost" size="sm">
              <Link href="/register">Create workspace</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/login">Sign in</Link>
            </Button>
          </div>
        )}
      </div>
    </header>
  );
}
