import { create } from "zustand";

import type { FilterState, TreeMode } from "../types/graph";

export type ThemeMode = "light" | "dark";
export type ActiveView = "tree" | "fan" | "traditional" | "timeline";
export type WorkspaceModal = "none" | "meta" | "blank";

interface UiStoreState {
  theme: ThemeMode;
  activeView: ActiveView;
  treeMode: TreeMode;
  ancestorDepth: number;
  descendantDepth: number;
  filters: FilterState;
  searchOpen: boolean;
  workspaceModal: WorkspaceModal;
  kinshipModalOpen: boolean;
  validatorModalOpen: boolean;
  ioModalOpen: boolean;
  syncModalOpen: boolean;

  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setActiveView: (view: ActiveView) => void;
  setTreeMode: (mode: TreeMode) => void;
  setAncestorDepth: (depth: number) => void;
  setDescendantDepth: (depth: number) => void;
  setFilter: <K extends keyof FilterState>(
    key: K,
    value: FilterState[K]
  ) => void;
  resetFilters: () => void;
  setSearchOpen: (open: boolean) => void;
  setWorkspaceModal: (modal: WorkspaceModal) => void;
  setKinshipModalOpen: (open: boolean) => void;
  setValidatorModalOpen: (open: boolean) => void;
  setIoModalOpen: (open: boolean) => void;
  setSyncModalOpen: (open: boolean) => void;
}

const DEFAULT_FILTERS: FilterState = {
  branch: null,
  gender: "ALL",
  livingStatus: "ALL",
};

function loadInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  const saved = window.localStorage.getItem("rootloom-theme");
  return saved === "dark" ? "dark" : "light";
}

function applyTheme(theme: ThemeMode): void {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = theme;
  }
  if (typeof window !== "undefined") {
    window.localStorage.setItem("rootloom-theme", theme);
  }
}

const initialTheme = loadInitialTheme();
applyTheme(initialTheme);

export const useUiStore = create<UiStoreState>((set) => ({
  theme: initialTheme,
  activeView: "tree",
  treeMode: "hourglass",
  ancestorDepth: 3,
  descendantDepth: 3,
  filters: { ...DEFAULT_FILTERS },
  searchOpen: false,
  workspaceModal: "none",
  kinshipModalOpen: false,
  validatorModalOpen: false,
  ioModalOpen: false,
  syncModalOpen: false,

  setTheme: (theme) => {
    applyTheme(theme);
    set({ theme });
  },

  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.theme === "light" ? "dark" : "light";
      applyTheme(next);
      return { theme: next };
    }),

  setActiveView: (activeView) => set({ activeView }),
  setTreeMode: (treeMode) => set({ treeMode }),
  setAncestorDepth: (depth) =>
    set({ ancestorDepth: Math.max(1, Math.min(6, depth)) }),
  setDescendantDepth: (depth) =>
    set({ descendantDepth: Math.max(1, Math.min(6, depth)) }),
  setFilter: (key, value) =>
    set((state) => ({ filters: { ...state.filters, [key]: value } })),
  resetFilters: () => set({ filters: { ...DEFAULT_FILTERS } }),
  setSearchOpen: (searchOpen) => set({ searchOpen }),
  setWorkspaceModal: (workspaceModal) => set({ workspaceModal }),
  setKinshipModalOpen: (kinshipModalOpen) => set({ kinshipModalOpen }),
  setValidatorModalOpen: (validatorModalOpen) => set({ validatorModalOpen }),
  setIoModalOpen: (ioModalOpen) => set({ ioModalOpen }),
  setSyncModalOpen: (syncModalOpen) => set({ syncModalOpen }),
}));
