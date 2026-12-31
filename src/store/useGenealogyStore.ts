import { create } from "zustand";

import type {
  ChildRelationType,
  Gender,
  QuickRelationKind,
} from "../types/domain";
import type { GenealogyGraph, NodePoint } from "../types/graph";
import type {
  CreateBlankGenealogyInput,
  CreateEventInput,
  CreatePersonInput,
  KinshipResult,
  SearchPersonResult,
  UpdateEventInput,
  UpdateFamilyInput,
  UpdateMetaInput,
  UpdatePersonInput,
  ValidationReport,
} from "../types/ipc";
import type {
  ConflictResolution,
  SyncConflictItem,
  SyncStatusSnapshot,
} from "../types/sync";
import {
  clearAvatarCache,
  formatIpcError,
  ipc,
  isBrowserMode,
} from "../lib/ipc";
import { computeQuickAddSpawnPosition } from "../canvas/layout/dagLayout";
import { useUiStore } from "./useUiStore";

export interface ToastMessage {
  id: number;
  kind: "info" | "success" | "error";
  text: string;
}

interface GenealogyStoreState {
  graph: GenealogyGraph | null;
  loading: boolean;
  error: string | null;
  focalPersonId: string | null;
  selectedPersonId: string | null;
  collapsedNodeIds: Set<string>;
  manualPositionsByView: Record<string, Record<string, NodePoint>>;
  drawerOpen: boolean;
  pendingFitToken: number;
  pendingCenterId: string | null;
  toast: ToastMessage | null;
  validationReport: ValidationReport | null;
  syncStatus: SyncStatusSnapshot | null;
  syncing: boolean;
  pendingConflicts: SyncConflictItem[];
  lastSyncPassphrase: string | null;

  loadGraph: (preserveFocus?: boolean) => Promise<void>;
  setFocalPerson: (id: string, center?: boolean) => void;
  selectPerson: (id: string | null, openDrawer?: boolean) => void;
  closeDrawer: () => void;
  toggleCollapse: (id: string) => void;
  setManualPosition: (viewKey: string, personId: string, pos: NodePoint) => void;
  clearManualPositions: (viewKey?: string) => void;
  requestFit: () => void;
  requestCenterOn: (id: string) => void;
  clearPendingCenter: () => void;
  showToast: (kind: ToastMessage["kind"], text: string) => void;
  clearToast: () => void;

  createPerson: (input: CreatePersonInput) => Promise<void>;
  updatePerson: (input: UpdatePersonInput) => Promise<void>;
  deletePerson: (id: string) => Promise<void>;
  addQuickRelation: (
    anchorPersonId: string,
    kind: QuickRelationKind,
    options?: {
      targetFamilyId?: string | null;
      childRelationType?: ChildRelationType | null;
    }
  ) => Promise<void>;
  updateFamily: (input: UpdateFamilyInput) => Promise<void>;
  linkChild: (
    familyId: string,
    childId: string,
    relationType: ChildRelationType,
    birthOrder?: number | null
  ) => Promise<void>;
  unlinkChild: (familyId: string, childId: string) => Promise<void>;
  createEvent: (input: CreateEventInput) => Promise<void>;
  updateEvent: (input: UpdateEventInput) => Promise<void>;
  deleteEvent: (id: string) => Promise<void>;
  updateMeta: (input: UpdateMetaInput) => Promise<void>;
  resetWithSample: () => Promise<void>;
  createBlankGenealogy: (input: CreateBlankGenealogyInput) => Promise<void>;
  searchPersons: (query: string) => Promise<SearchPersonResult[]>;
  computeKinship: (fromId: string, toId: string) => Promise<KinshipResult | null>;
  runValidation: () => Promise<ValidationReport | null>;
  refreshSyncStatus: () => Promise<void>;
  runSync: (
    passphrase?: string | null,
    resolutions?: ConflictResolution[]
  ) => Promise<boolean>;
  clearPendingConflicts: () => void;
}

let toastSeq = 0;
const BROWSER_LAYOUT_KEY = "rootloom-browser-layout-v1";

function loadBrowserManualPositions(): Record<
  string,
  Record<string, NodePoint>
> {
  if (!isBrowserMode || typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(BROWSER_LAYOUT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, Record<string, NodePoint>>)
      : {};
  } catch {
    return {};
  }
}

function saveBrowserManualPositions(
  positions: Record<string, Record<string, NodePoint>>
): void {
  if (!isBrowserMode || typeof window === "undefined") return;
  try {
    if (Object.keys(positions).length === 0) {
      window.localStorage.removeItem(BROWSER_LAYOUT_KEY);
    } else {
      window.localStorage.setItem(BROWSER_LAYOUT_KEY, JSON.stringify(positions));
    }
  } catch {
    // Layout persistence is best-effort; dragging still works in memory.
  }
}

export function makeViewKey(
  focalPersonId: string | null,
  treeMode: string
): string {
  return `${focalPersonId ?? "__auto__"}:${treeMode}`;
}

export const useGenealogyStore = create<GenealogyStoreState>((set, get) => ({
  graph: null,
  loading: false,
  error: null,
  focalPersonId: null,
  selectedPersonId: null,
  collapsedNodeIds: new Set<string>(),
  manualPositionsByView: loadBrowserManualPositions(),
  drawerOpen: false,
  pendingFitToken: 0,
  pendingCenterId: null,
  toast: null,
  validationReport: null,
  syncStatus: null,
  syncing: false,
  pendingConflicts: [],
  lastSyncPassphrase: null,

  showToast: (kind, text) => {
    toastSeq += 1;
    set({ toast: { id: toastSeq, kind, text } });
  },

  clearToast: () => set({ toast: null }),

  loadGraph: async (preserveFocus = false) => {
    set({ loading: !get().graph, error: null });
    try {
      const graph = await ipc.loadGraph();
      const prevFocal = get().focalPersonId;
      const prevSelected = get().selectedPersonId;
      const personIds = new Set(graph.persons.map((p) => p.id));

      const nextFocal =
        preserveFocus && prevFocal && personIds.has(prevFocal)
          ? prevFocal
          : graph.suggestedFocalId ?? graph.persons[0]?.id ?? null;

      const nextSelected =
        preserveFocus && prevSelected && personIds.has(prevSelected)
          ? prevSelected
          : null;

      set((state) => ({
        graph,
        loading: false,
        error: null,
        focalPersonId: nextFocal,
        selectedPersonId: nextSelected,
        manualPositionsByView: preserveFocus
          ? state.manualPositionsByView
          : isBrowserMode
            ? loadBrowserManualPositions()
            : {},
        drawerOpen: nextSelected ? state.drawerOpen : false,
        pendingFitToken: preserveFocus
          ? state.pendingFitToken
          : state.pendingFitToken + 1,
      }));
      void get().runValidation();
      if (!isBrowserMode) void get().refreshSyncStatus();
    } catch (err) {
      const message = formatIpcError(err);
      set({ loading: false, error: message });
      get().showToast("error", message);
    }
  },

  setFocalPerson: (id, center = true) => {
    set({
      focalPersonId: id,
      selectedPersonId: id,
      pendingCenterId: center ? id : null,
    });
  },

  selectPerson: (id, openDrawer = true) => {
    set({
      selectedPersonId: id,
      drawerOpen: id !== null && openDrawer,
    });
  },

  closeDrawer: () => set({ drawerOpen: false }),

  toggleCollapse: (id) => {
    set((state) => {
      const next = new Set(state.collapsedNodeIds);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return { collapsedNodeIds: next };
    });
  },

  setManualPosition: (viewKey, personId, pos) => {
    set((state) => {
      const view = state.manualPositionsByView[viewKey] ?? {};
      const next = {
        ...state.manualPositionsByView,
        [viewKey]: {
          ...view,
          [personId]: { x: pos.x, y: pos.y },
        },
      };
      saveBrowserManualPositions(next);
      return { manualPositionsByView: next };
    });
  },

  clearManualPositions: (viewKey) => {
    set((state) => {
      if (!viewKey) {
        saveBrowserManualPositions({});
        return { manualPositionsByView: {} };
      }
      if (!(viewKey in state.manualPositionsByView)) return {};
      const next = { ...state.manualPositionsByView };
      delete next[viewKey];
      saveBrowserManualPositions(next);
      return { manualPositionsByView: next };
    });
  },

  requestFit: () =>
    set((state) => ({ pendingFitToken: state.pendingFitToken + 1 })),

  requestCenterOn: (id) => set({ pendingCenterId: id }),

  clearPendingCenter: () => set({ pendingCenterId: null }),

  createPerson: async (input) => {
    try {
      const created = await ipc.createPerson(input);
      await get().loadGraph(true);
      set({
        selectedPersonId: created.id,
        drawerOpen: true,
        pendingCenterId: created.id,
      });
      get().showToast("success", `已新增人物「${created.surname}${created.givenName}」`);
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  updatePerson: async (input) => {
    try {
      await ipc.updatePerson(input);
      await get().loadGraph(true);
      get().showToast("success", "档案已保存");
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  deletePerson: async (id) => {
    try {
      await ipc.softDeletePerson(id);
      await get().loadGraph(true);
      const { graph, focalPersonId } = get();
      if (!focalPersonId && graph?.suggestedFocalId) {
        set({ focalPersonId: graph.suggestedFocalId });
      }
      set((state) => {
        const next: Record<string, Record<string, NodePoint>> = {};
        for (const [viewKey, entries] of Object.entries(
          state.manualPositionsByView
        )) {
          const filtered: Record<string, NodePoint> = {};
          for (const [pid, pos] of Object.entries(entries)) {
            if (pid !== id) filtered[pid] = pos;
          }
          if (Object.keys(filtered).length > 0) next[viewKey] = filtered;
        }
        saveBrowserManualPositions(next);
        return {
          manualPositionsByView: next,
          selectedPersonId: null,
          drawerOpen: false,
        };
      });
      get().showToast("info", "人物已移出族谱（软删除墓碑已记录）");
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  addQuickRelation: async (anchorPersonId, kind, options) => {
    try {
      const result = await ipc.addQuickRelation({
        anchorPersonId,
        kind,
        targetFamilyId: options?.targetFamilyId ?? null,
        childRelationType: options?.childRelationType ?? null,
      });
      await get().loadGraph(true);
      // Ensure collapsed parent is expanded when adding a child
      if (kind === "child") {
        set((state) => {
          const next = new Set(state.collapsedNodeIds);
          next.delete(anchorPersonId);
          return { collapsedNodeIds: next };
        });
      }
      const state = get();
      if (state.graph) {
        const uiState = useUiStore.getState();
        const viewKey = makeViewKey(state.focalPersonId, uiState.treeMode);
        const viewOverrides = state.manualPositionsByView[viewKey] ?? {};
        const spawnPos = computeQuickAddSpawnPosition({
          graph: state.graph,
          layoutOptions: {
            focalPersonId: state.focalPersonId,
            treeMode: uiState.treeMode,
            ancestorDepth: uiState.ancestorDepth,
            descendantDepth: uiState.descendantDepth,
            collapsedNodeIds: state.collapsedNodeIds,
          },
          manualPositions: viewOverrides,
          createdPersonId: result.createdPerson.id,
          anchorPersonId,
          kind,
          family: result.family,
        });
        if (spawnPos) {
          get().setManualPosition(viewKey, result.createdPerson.id, spawnPos);
        }
      }
      set({
        selectedPersonId: result.createdPerson.id,
        drawerOpen: true,
      });
      const labelMap: Record<QuickRelationKind, string> = {
        parents: "父母",
        spouse: "配偶",
        child: "子女",
        sibling: "兄弟姐妹",
      };
      get().showToast(
        "success",
        `已快捷新增${labelMap[kind]}，请在右侧完善档案`
      );
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  updateFamily: async (input) => {
    try {
      await ipc.updateFamily(input);
      await get().loadGraph(true);
      get().showToast("success", "家庭关系已更新");
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  linkChild: async (familyId, childId, relationType, birthOrder) => {
    try {
      await ipc.linkChild({
        familyId,
        childId,
        relationType,
        birthOrder: birthOrder ?? null,
      });
      await get().loadGraph(true);
      get().showToast("success", "亲子关系已更新");
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  unlinkChild: async (familyId, childId) => {
    try {
      await ipc.unlinkChild(familyId, childId);
      await get().loadGraph(true);
      get().showToast("info", "已解除亲子关联");
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  createEvent: async (input) => {
    try {
      await ipc.createEvent(input);
      await get().loadGraph(true);
      get().showToast("success", "已添加大事记");
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  updateEvent: async (input) => {
    try {
      await ipc.updateEvent(input);
      await get().loadGraph(true);
      get().showToast("success", "大事记已更新");
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  deleteEvent: async (id) => {
    try {
      await ipc.deleteEvent(id);
      await get().loadGraph(true);
      get().showToast("info", "大事记已删除");
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  updateMeta: async (input) => {
    try {
      await ipc.updateMeta(input);
      await get().loadGraph(true);
      get().showToast("success", "族谱元信息与字辈诗已保存");
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  resetWithSample: async () => {
    try {
      const graph = await ipc.resetWithSample();
      clearAvatarCache();
      set((state) => ({
        graph,
        focalPersonId: graph.suggestedFocalId ?? graph.persons[0]?.id ?? null,
        selectedPersonId: null,
        drawerOpen: false,
        collapsedNodeIds: new Set<string>(),
        manualPositionsByView: {},
        pendingFitToken: state.pendingFitToken + 1,
      }));
      get().showToast("success", "已载入「江南林氏 · 崇本堂」示例族谱");
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  createBlankGenealogy: async (input) => {
    try {
      const graph = await ipc.createBlankGenealogy(input);
      clearAvatarCache();
      const founderId = graph.suggestedFocalId ?? graph.persons[0]?.id ?? null;
      set((state) => ({
        graph,
        focalPersonId: founderId,
        selectedPersonId: founderId,
        drawerOpen: founderId !== null,
        collapsedNodeIds: new Set<string>(),
        manualPositionsByView: {},
        pendingFitToken: state.pendingFitToken + 1,
      }));
      get().showToast("success", `已创建「${input.familyName}」新族谱`);
    } catch (err) {
      get().showToast("error", formatIpcError(err));
    }
  },

  searchPersons: async (query) => {
    try {
      return await ipc.searchPersons(query, 24);
    } catch (err) {
      get().showToast("error", formatIpcError(err));
      return [];
    }
  },

  computeKinship: async (fromId, toId) => {
    try {
      return await ipc.computeKinship(fromId, toId);
    } catch (err) {
      get().showToast("error", formatIpcError(err));
      return null;
    }
  },

  runValidation: async () => {
    try {
      const report = await ipc.validateGenealogy();
      set({ validationReport: report });
      return report;
    } catch (err) {
      get().showToast("error", formatIpcError(err));
      return null;
    }
  },

  refreshSyncStatus: async () => {
    if (isBrowserMode) return;
    try {
      const syncStatus = await ipc.getSyncStatus();
      set({ syncStatus });
    } catch {
      // Keep UI responsive even if keychain/sync status is unavailable
    }
  },

  runSync: async (passphrase, resolutions) => {
    if (isBrowserMode) {
      get().showToast("error", "浏览器示范版未启用任何云同步或桌面钥匙圈功能");
      return false;
    }
    const activePass =
      passphrase !== undefined ? passphrase : get().lastSyncPassphrase;
    set({ syncing: true, lastSyncPassphrase: activePass ?? null });
    try {
      const res = await ipc.runSyncNow(activePass, resolutions);
      if (res.status === "conflict") {
        set({ syncing: false, pendingConflicts: res.conflicts });
        get().showToast("info", res.commitSummary);
        return false;
      }
      set({ syncing: false, pendingConflicts: [] });
      await get().loadGraph(true);
      await get().refreshSyncStatus();
      get().showToast("success", res.commitSummary);
      return true;
    } catch (err) {
      set({ syncing: false });
      get().showToast("error", formatIpcError(err));
      return false;
    }
  },

  clearPendingConflicts: () => set({ pendingConflicts: [] }),
}));

export function matchesFilter(
  gender: Gender,
  branchName: string | null,
  isLiving: boolean,
  filter: {
    branch: string | null;
    gender: Gender | "ALL";
    livingStatus: "ALL" | "LIVING" | "DECEASED";
  }
): boolean {
  if (filter.branch && branchName !== filter.branch) return false;
  if (filter.gender !== "ALL" && gender !== filter.gender) return false;
  if (filter.livingStatus === "LIVING" && !isLiving) return false;
  if (filter.livingStatus === "DECEASED" && isLiving) return false;
  return true;
}
