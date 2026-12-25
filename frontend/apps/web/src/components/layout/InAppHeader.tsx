"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Languages, Moon, Sun } from "lucide-react";
import { useLocaleStore } from "@/stores/use-locale-store";
import { useSessionStore } from "@/stores/use-session-store";
import { Button } from "@/components/ui/button";

const THEME_STORAGE_KEY = "clearport_theme";

export function InAppHeader() {
  const user = useSessionStore((s) => s.user);
  const { locale, hydrate, toggleLocale } = useLocaleStore();
  const [dark, setDark] = useState(false);

  useEffect(() => {
    hydrate();
    try {
      const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
      const isDark =
        savedTheme === "dark" ||
        (savedTheme !== "light" && document.documentElement.classList.contains("dark"));
      setDark(isDark);
      document.documentElement.classList.toggle("dark", isDark);
    } catch {
      // ignore storage errors
    }
  }, [hydrate]);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  };

  return (
    <header className="flex items-center justify-end border-b bg-background/90 px-6 py-3 backdrop-blur">
      <div className="flex items-center gap-2.5 text-sm">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={toggleLocale}
          title={locale === "en" ? "বাংলায় দেখুন" : "Switch to English"}
          aria-label="Toggle language"
          className="h-8 gap-1.5 px-2.5 font-mono text-xs"
        >
          <Languages className="size-3.5 text-accent" />
          <span>{locale === "en" ? "বাংলা" : "EN"}</span>
        </Button>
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
              <Link href="/register">{locale === "bn" ? "নতুন ওয়ার্কস্পেস" : "Create workspace"}</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/login">{locale === "bn" ? "সাইন ইন" : "Sign in"}</Link>
            </Button>
          </div>
        )}
      </div>
    </header>
  );
}
