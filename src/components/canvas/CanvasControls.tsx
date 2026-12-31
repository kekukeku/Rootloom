import { useMemo, useState } from "react";
import {
  Crosshair,
  Filter,
  Info,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
} from "lucide-react";

import type { Gender } from "../../types/domain";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { useUiStore } from "../../store/useUiStore";

interface CanvasControlsProps {
  zoom: number;
  onFit: () => void;
  onCenterFocal: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  hasManualPositions: boolean;
  onResetLayout: () => void;
}

export function CanvasControls({
  zoom,
  onFit,
  onCenterFocal,
  onZoomIn,
  onZoomOut,
  hasManualPositions,
  onResetLayout,
}: CanvasControlsProps) {
  const persons = useGenealogyStore((s) => s.graph?.persons ?? []);
  const treeMode = useUiStore((s) => s.treeMode);
  const setTreeMode = useUiStore((s) => s.setTreeMode);
  const ancestorDepth = useUiStore((s) => s.ancestorDepth);
  const descendantDepth = useUiStore((s) => s.descendantDepth);
  const setAncestorDepth = useUiStore((s) => s.setAncestorDepth);
  const setDescendantDepth = useUiStore((s) => s.setDescendantDepth);
  const filters = useUiStore((s) => s.filters);
  const setFilter = useUiStore((s) => s.setFilter);
  const resetFilters = useUiStore((s) => s.resetFilters);

  const [filterOpen, setFilterOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);

  const branches = useMemo(() => {
    const set = new Set<string>();
    for (const p of persons) {
      if (p.branchName) set.add(p.branchName);
    }
    return Array.from(set).sort();
  }, [persons]);

  const activeFilterCount =
    (filters.branch ? 1 : 0) +
    (filters.gender !== "ALL" ? 1 : 0) +
    (filters.livingStatus !== "ALL" ? 1 : 0);

  return (
    <div className="pointer-events-auto absolute bottom-5 left-5 z-20 flex flex-col items-start gap-2">
      {legendOpen && (
        <div className="w-60 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3 text-[11px] shadow-[var(--shadow-float)]">
          <div className="mb-2 font-semibold text-[var(--ink-primary)]">连线与标记图例</div>
          <div className="space-y-1.5 text-[var(--ink-secondary)]">
            <div className="flex items-center gap-2">
              <span className="h-0.5 w-6 bg-[var(--edge-line)]" />
              <span>亲生血缘连线</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-6 border-t border-dashed border-[var(--edge-line)]" />
              <span>过继（嗣）/ 收养（养）/ 继子女</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-0.5 w-6 bg-[var(--edge-spouse)]" />
              <span>婚姻连线（支持多配偶再婚）</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-6 border-t border-dashed border-[var(--edge-spouse)]" />
              <span>离异（离）/ 丧偶（故）标记</span>
            </div>
          </div>
        </div>
      )}

      {filterOpen && (
        <div className="w-64 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5 shadow-[var(--shadow-float)]">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--ink-primary)]">
              高亮筛选
            </span>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="flex items-center gap-1 text-[11px] text-[var(--accent-vermilion)] hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                重置
              </button>
            )}
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="archival-label">房支 / 派系</label>
              <select
                className="archival-input py-1.5 text-xs"
                value={filters.branch ?? ""}
                onChange={(e) => setFilter("branch", e.target.value || null)}
              >
                <option value="">全部房支</option>
                {branches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="archival-label">性别</label>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { value: "ALL", label: "全部" },
                    { value: "M", label: "男" },
                    { value: "F", label: "女" },
                  ] as Array<{ value: Gender | "ALL"; label: string }>
                ).map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setFilter("gender", item.value)}
                    className={`rounded-lg border py-1 text-[11px] transition ${
                      filters.gender === item.value
                        ? "border-[var(--accent-vermilion)] bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)] font-medium"
                        : "border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="archival-label">在世状态</label>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { value: "ALL", label: "全部" },
                    { value: "LIVING", label: "在世" },
                    { value: "DECEASED", label: "已故" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setFilter("livingStatus", item.value)}
                    className={`rounded-lg border py-1 text-[11px] transition ${
                      filters.livingStatus === item.value
                        ? "border-[var(--accent-indigo)] bg-[var(--accent-indigo-soft)] text-[var(--accent-indigo)] font-medium"
                        : "border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-2.5">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="archival-label">上溯代数</label>
                  <input
                    type="number"
                    min={1}
                    max={6}
                    disabled={treeMode === "pagoda"}
                    value={ancestorDepth}
                    onChange={(e) => setAncestorDepth(Number(e.target.value) || 1)}
                    className="archival-input py-1 text-xs disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="archival-label">下延代数</label>
                  <input
                    type="number"
                    min={1}
                    max={6}
                    value={descendantDepth}
                    onChange={(e) => setDescendantDepth(Number(e.target.value) || 1)}
                    className="archival-input py-1 text-xs"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]/95 p-1 shadow-[var(--shadow-float)] backdrop-blur-sm">
        {/* Hourglass / Pagoda switch */}
        <div className="flex items-center rounded-lg bg-[var(--bg-elevated)] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setTreeMode("hourglass")}
            className={`rounded-md px-2 py-1 font-medium transition ${
              treeMode === "hourglass"
                ? "bg-[var(--bg-card)] text-[var(--ink-primary)] shadow-sm"
                : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            }`}
          >
            沙漏图
          </button>
          <button
            type="button"
            onClick={() => setTreeMode("pagoda")}
            className={`rounded-md px-2 py-1 font-medium transition ${
              treeMode === "pagoda"
                ? "bg-[var(--bg-card)] text-[var(--ink-primary)] shadow-sm"
                : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            }`}
          >
            宝塔图
          </button>
        </div>

        <div className="mx-1 h-4 w-px bg-[var(--border-subtle)]" />

        <button
          type="button"
          onClick={onCenterFocal}
          className="rounded-lg p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
          title="居中焦点人物"
        >
          <Crosshair className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onFit}
          className="rounded-lg p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
          title="适应画布"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onResetLayout}
          disabled={!hasManualPositions}
          title="一鍵歸位（回到預設樹狀排列）"
          className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition ${
            hasManualPositions
              ? "bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)] hover:brightness-95"
              : "cursor-not-allowed text-[var(--ink-muted)] opacity-50"
          }`}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>一鍵歸位</span>
        </button>

        <div className="mx-1 h-4 w-px bg-[var(--border-subtle)]" />

        <button
          type="button"
          onClick={onZoomOut}
          className="rounded-lg p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
          title="缩小"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="w-10 text-center text-[11px] tabular-nums text-[var(--ink-muted)]">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={onZoomIn}
          className="rounded-lg p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
          title="放大"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>

        <div className="mx-1 h-4 w-px bg-[var(--border-subtle)]" />

        <button
          type="button"
          onClick={() => {
            setFilterOpen((v) => !v);
            setLegendOpen(false);
          }}
          className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition ${
            filterOpen || activeFilterCount > 0
              ? "bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)]"
              : "text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
          }`}
          title="筛选与代数控制"
        >
          <Filter className="h-3.5 w-3.5" />
          <span>筛选</span>
          {activeFilterCount > 0 && (
            <span className="rounded-full bg-[var(--accent-vermilion)] px-1 text-[9px] text-white">
              {activeFilterCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setLegendOpen((v) => !v);
            setFilterOpen(false);
          }}
          className={`rounded-lg p-1.5 transition ${
            legendOpen
              ? "bg-[var(--accent-indigo-soft)] text-[var(--accent-indigo)]"
              : "text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
          }`}
          title="图例说明"
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
