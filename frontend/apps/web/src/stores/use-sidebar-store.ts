import { create } from "zustand";

interface SidebarState {
  isOpen: boolean;
  mobileOpen: boolean;
  setIsOpen: (open: boolean) => void;
  setMobileOpen: (open: boolean) => void;
  toggle: () => void;
}

export const useSidebarStore = create<SidebarState>((set) => ({
  isOpen: true,
  mobileOpen: false,
  setIsOpen: (isOpen) => set({ isOpen }),
  setMobileOpen: (mobileOpen) => set({ mobileOpen }),
  toggle: () =>
    set((state) => {
      if (typeof window !== "undefined" && window.innerWidth < 768) {
        return { mobileOpen: !state.mobileOpen };
      }
      return { isOpen: !state.isOpen };
    }),
}));
