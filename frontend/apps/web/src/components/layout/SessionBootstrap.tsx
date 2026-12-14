"use client";

import { useEffect } from "react";
import { useSessionStore } from "@/stores/use-session-store";

export function SessionBootstrap() {
  const fetchSession = useSessionStore((s) => s.fetchSession);

  useEffect(() => {
    void fetchSession();
  }, [fetchSession]);

  return null;
}
