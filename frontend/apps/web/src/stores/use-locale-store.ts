"use client";

import { create } from "zustand";

export type AppLocale = "en" | "bn";

interface LocaleState {
  locale: AppLocale;
  hydrated: boolean;
  hydrate: () => void;
  setLocale: (locale: AppLocale) => void;
  toggleLocale: () => void;
}

const STORAGE_KEY = "clearport_locale";

export const useLocaleStore = create<LocaleState>((set, get) => ({
  locale: "en",
  hydrated: false,
  hydrate: () => {
    if (get().hydrated || typeof window === "undefined") return;
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "bn" || saved === "en") {
        document.documentElement.lang = saved;
        set({ locale: saved, hydrated: true });
        return;
      }
    } catch {
      // ignore storage errors
    }
    set({ hydrated: true });
  },
  setLocale: (locale) => {
    if (typeof window !== "undefined") {
      document.documentElement.lang = locale;
      try {
        window.localStorage.setItem(STORAGE_KEY, locale);
      } catch {
        // ignore storage errors
      }
    }
    set({ locale, hydrated: true });
  },
  toggleLocale: () => {
    const next: AppLocale = get().locale === "en" ? "bn" : "en";
    get().setLocale(next);
  },
}));
