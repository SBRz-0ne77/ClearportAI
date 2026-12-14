import { create } from "zustand";
import type { SessionUser } from "@clearport/contracts";
import { apiRequest, setApiCsrfToken } from "@/lib/api-client";

interface SessionState {
  user: SessionUser | null;
  loaded: boolean;
  setUser: (user: SessionUser | null) => void;
  fetchSession: () => Promise<void>;
  logout: () => Promise<void>;
}

export const useSessionStore = create<SessionState>((set) => ({
  user: null,
  loaded: false,
  setUser: (user) => {
    setApiCsrfToken(user?.csrfToken ?? null);
    set({ user, loaded: true });
  },
  fetchSession: async () => {
    try {
      const data = await apiRequest<{ user: SessionUser | null }>("/auth/me");
      setApiCsrfToken(data.user?.csrfToken ?? null);
      set({ user: data.user, loaded: true });
    } catch {
      setApiCsrfToken(null);
      set({ user: null, loaded: true });
    }
  },
  logout: async () => {
    try {
      await apiRequest("/auth/logout", { method: "POST" });
    } finally {
      setApiCsrfToken(null);
      set({ user: null });
    }
  },
}));
