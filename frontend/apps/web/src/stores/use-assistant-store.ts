import { create } from "zustand";
import type { AgentId, AiChatMessage } from "@clearport/contracts";

interface OpenOptions {
  agentId?: AgentId;
  context?: string;
  shipmentId?: string;
  prefillPrompt?: string;
}

interface AssistantState {
  isOpen: boolean;
  expanded: boolean;
  activeAgent: AgentId;
  userPinnedAgent: boolean;
  customContext: string | null;
  shipmentId: string | null;
  pendingPrompt: string | null;
  threads: Record<AgentId, AiChatMessage[]>;
  open: (opts?: OpenOptions) => void;
  close: () => void;
  toggle: () => void;
  toggleExpanded: () => void;
  setActiveAgent: (agentId: AgentId, pinned?: boolean) => void;
  clearCustomContext: () => void;
  consumePendingPrompt: () => void;
  setThread: (agentId: AgentId, messages: AiChatMessage[]) => void;
  resetThread: (agentId: AgentId) => void;
}

export const useAssistantStore = create<AssistantState>((set) => ({
  isOpen: false,
  expanded: false,
  activeAgent: "lc-auditor",
  userPinnedAgent: false,
  customContext: null,
  shipmentId: null,
  pendingPrompt: null,
  threads: {
    "lc-auditor": [],
    "hs-classifier": [],
    "port-forecaster": [],
    "cost-optimizer": [],
  },
  open: (opts) =>
    set((state) => ({
      isOpen: true,
      activeAgent: opts?.agentId ?? state.activeAgent,
      userPinnedAgent: opts?.agentId ? true : state.userPinnedAgent,
      customContext: opts?.context ?? state.customContext,
      shipmentId: opts?.shipmentId ?? state.shipmentId,
      pendingPrompt: opts?.prefillPrompt ?? state.pendingPrompt,
    })),
  close: () => set({ isOpen: false }),
  toggle: () => set((state) => ({ isOpen: !state.isOpen })),
  toggleExpanded: () => set((state) => ({ expanded: !state.expanded })),
  setActiveAgent: (agentId, pinned = true) =>
    set((state) => ({
      activeAgent: agentId,
      userPinnedAgent: pinned ? true : state.userPinnedAgent,
    })),
  clearCustomContext: () => set({ customContext: null, shipmentId: null }),
  consumePendingPrompt: () => set({ pendingPrompt: null }),
  setThread: (agentId, messages) =>
    set((state) => ({
      threads: { ...state.threads, [agentId]: messages },
    })),
  resetThread: (agentId) =>
    set((state) => ({
      threads: { ...state.threads, [agentId]: [] },
    })),
}));
