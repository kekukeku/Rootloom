import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ViewportTransform } from "../../types/graph";
import {
  createIncrementalLayoutUpdater,
} from "../../canvas/layout/dagLayout";
import { TreeRenderer } from "../../canvas/renderers/TreeRenderer";
import { getAvatarDataUrl } from "../../lib/ipc";
import {
  makeViewKey,
  useGenealogyStore,
} from "../../store/useGenealogyStore";
import { useUiStore } from "../../store/useUiStore";
import { CanvasControls } from "./CanvasControls";
import { Minimap } from "./Minimap";

export function GenealogyCanvas() {
  const graph = useGenealogyStore((s) => s.graph);
  const focalPersonId = useGenealogyStore((s) => s.focalPersonId);
  const selectedPersonId = useGenealogyStore((s) => s.selectedPersonId);
  const collapsedNodeIds = useGenealogyStore((s) => s.collapsedNodeIds);
  const pendingFitToken = useGenealogyStore((s) => s.pendingFitToken);
  const pendingCenterId = useGenealogyStore((s) => s.pendingCenterId);
  const manualPositionsByView = useGenealogyStore(
    (s) => s.manualPositionsByView
  );

  const selectPerson = useGenealogyStore((s) => s.selectPerson);
  const setFocalPerson = useGenealogyStore((s) => s.setFocalPerson);
  const addQuickRelation = useGenealogyStore((s) => s.addQuickRelation);
  const toggleCollapse = useGenealogyStore((s) => s.toggleCollapse);
  const clearPendingCenter = useGenealogyStore((s) => s.clearPendingCenter);
  const clearManualPositions = useGenealogyStore(
    (s) => s.clearManualPositions
  );

  const treeMode = useUiStore((s) => s.treeMode);
  const ancestorDepth = useUiStore((s) => s.ancestorDepth);
  const descendantDepth = useUiStore((s) => s.descendantDepth);
  const filters = useUiStore((s) => s.filters);

  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const rendererRef = useRef<TreeRenderer | null>(null);
  const [viewport, setViewport] = useState<ViewportTransform>({ x: 0, y: 0, k: 1 });
  const [containerSize, setContainerSize] = useState({ width: 1200, height: 800 });
  const [avatarUrls, setAvatarUrls] = useState<Record<string, string>>({});

  const viewKey = makeViewKey(focalPersonId, treeMode);
  const viewManualPositions = manualPositionsByView[viewKey];
  const EMPTY_MANUAL: Record<string, { x: number; y: number }> = {};

  const layoutUpdater = useMemo(() => {
    if (!graph) return null;
    return createIncrementalLayoutUpdater(graph, {
      focalPersonId,
      treeMode,
      ancestorDepth,
      descendantDepth,
      collapsedNodeIds,
    });
  }, [
    graph,
    focalPersonId,
    treeMode,
    ancestorDepth,
    descendantDepth,
    collapsedNodeIds,
  ]);

  const layout = useMemo(() => {
    if (!layoutUpdater) return null;
    return layoutUpdater.buildLayout(viewManualPositions);
  }, [layoutUpdater, viewManualPositions]);

  const manualPersonIds = useMemo(
    () => new Set(Object.keys(viewManualPositions ?? EMPTY_MANUAL)),
    [viewManualPositions]
  );

  const hasManualPositions = Object.keys(
    viewManualPositions ?? EMPTY_MANUAL
  ).length > 0;

  const hasActiveFilter =
    filters.branch !== null ||
    filters.gender !== "ALL" ||
    filters.livingStatus !== "ALL";

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setContainerSize({ width: rect.width, height: rect.height });
    };
    updateSize();
    const obs = new ResizeObserver(updateSize);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const renderer = new TreeRenderer(svgEl, {
      onSelectPerson: (id) => useGenealogyStore.getState().selectPerson(id, id !== null),
      onSetFocalPerson: (id) => useGenealogyStore.getState().setFocalPerson(id, true),
      onQuickAdd: (personId, kind) => {
        void useGenealogyStore.getState().addQuickRelation(personId, kind);
      },
      onToggleCollapse: (personId) => useGenealogyStore.getState().toggleCollapse(personId),
      onViewportChange: (t) => setViewport(t),
      onMovePerson: (personId, pos) => {
        const state = useGenealogyStore.getState();
        const uiState = useUiStore.getState();
        state.setManualPosition(
          makeViewKey(state.focalPersonId, uiState.treeMode),
          personId,
          pos
        );
      },
    });
    rendererRef.current = renderer;

    return () => {
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!layout) return;
    const hashes = Array.from(
      new Set(
        layout.nodes
          .map((n) => n.person.avatarAssetHash)
          .filter((hash): hash is string => Boolean(hash))
      )
    );
    if (hashes.length === 0) return;
    let cancelled = false;
    for (const hash of hashes) {
      getAvatarDataUrl(hash)
        .then((url) => {
          if (cancelled) return;
          setAvatarUrls((prev) =>
            prev[hash] === url ? prev : { ...prev, [hash]: url }
          );
        })
        .catch(() => {
          // Leave unresolved avatars as seal initials.
        });
    }
    return () => {
      cancelled = true;
    };
  }, [layout]);

  useEffect(() => {
    if (!rendererRef.current || !layout || !graph) return;
    rendererRef.current.render({
      graph,
      layout,
      selectedPersonId,
      filters,
      hasActiveFilter,
      avatarUrls,
      manualPersonIds,
      layoutUpdater: layoutUpdater ?? undefined,
    });
  }, [
    graph,
    layout,
    selectedPersonId,
    filters,
    hasActiveFilter,
    avatarUrls,
    manualPersonIds,
    layoutUpdater,
  ]);

  useEffect(() => {
    if (!rendererRef.current || !layout || layout.nodes.length === 0) return;
    const timer = window.setTimeout(() => {
      rendererRef.current?.fitToView(pendingFitToken > 1);
    }, 30);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingFitToken, layout === null]);

  useEffect(() => {
    if (!pendingCenterId || !rendererRef.current || !layout) return;
    rendererRef.current.centerOnPerson(pendingCenterId, 0.96, true);
    clearPendingCenter();
  }, [pendingCenterId, layout, clearPendingCenter]);

  const handleFit = useCallback(() => {
    rendererRef.current?.fitToView(true);
  }, []);

  const handleCenterFocal = useCallback(() => {
    if (layout?.focalNodeId) {
      rendererRef.current?.centerOnPerson(layout.focalNodeId, 0.98, true);
    }
  }, [layout?.focalNodeId]);

  const handleResetLayout = useCallback(() => {
    rendererRef.current?.animateResetToAuto(() => clearManualPositions(viewKey));
  }, [clearManualPositions, viewKey]);

  const handleZoomIn = useCallback(() => rendererRef.current?.zoomBy(1.22), []);
  const handleZoomOut = useCallback(() => rendererRef.current?.zoomBy(0.82), []);
  const handlePanTo = useCallback((wx: number, wy: number) => {
    rendererRef.current?.panToWorld(wx, wy);
  }, []);

  // Avoid unused lint warnings if callbacks are kept stable via getState
  void selectPerson;
  void setFocalPerson;
  void addQuickRelation;
  void toggleCollapse;

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-[var(--bg-canvas)]"
    >
      <svg
        ref={svgRef}
        data-export-canvas="tree"
        className="block h-full w-full select-none"
        role="img"
        aria-label="族谱交互世系图"
      />

      {layout && layout.nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-6 py-5 text-center shadow-[var(--shadow-card)]">
            <p className="font-serif-archival text-base font-medium text-[var(--ink-primary)]">
              当前族谱暂无人物
            </p>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              点击右上角「新增」创建第一位家族成员
            </p>
          </div>
        </div>
      )}

      <CanvasControls
        zoom={viewport.k}
        onFit={handleFit}
        onCenterFocal={handleCenterFocal}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        hasManualPositions={hasManualPositions}
        onResetLayout={handleResetLayout}
      />

      {layout && layout.nodes.length > 0 && (
        <Minimap
          layout={layout}
          viewport={viewport}
          containerWidth={containerSize.width}
          containerHeight={containerSize.height}
          onPanTo={handlePanTo}
        />
      )}
    </div>
  );
}
