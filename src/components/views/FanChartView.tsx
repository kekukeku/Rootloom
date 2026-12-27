import { useEffect, useMemo, useRef, useState } from "react";
import { Maximize2 } from "lucide-react";

import type { Gender } from "../../types/domain";
import { computeFanLayout } from "../../canvas/layout/fanLayout";
import { FanRenderer } from "../../canvas/renderers/FanRenderer";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { fullName } from "../../lib/dateFormat";

export function FanChartView() {
  const graph = useGenealogyStore((s) => s.graph);
  const focalPersonId = useGenealogyStore((s) => s.focalPersonId);
  const selectedPersonId = useGenealogyStore((s) => s.selectedPersonId);

  const [maxGenerations, setMaxGenerations] = useState(5);
  const [spanDegrees, setSpanDegrees] = useState(240);
  const [showAllEmptySlots, setShowAllEmptySlots] = useState(false);

  const svgRef = useRef<SVGSVGElement>(null);
  const rendererRef = useRef<FanRenderer | null>(null);

  const layout = useMemo(() => {
    if (!graph) return null;
    return computeFanLayout(graph, {
      focalPersonId,
      maxGenerations,
      spanDegrees,
      showAllEmptySlots,
    });
  }, [graph, focalPersonId, maxGenerations, spanDegrees, showAllEmptySlots]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const renderer = new FanRenderer(svgEl, {
      onSelectPerson: (id) => useGenealogyStore.getState().selectPerson(id, true),
      onSetFocalPerson: (id) => useGenealogyStore.getState().setFocalPerson(id, false),
      onFillPlaceholder: (childPersonId: string, expectedGender: Gender) => {
        const label = expectedGender === "M" ? "父亲" : "母亲";
        const store = useGenealogyStore.getState();
        const child = store.graph?.persons.find((p) => p.id === childPersonId);
        const desc = child ? `「${fullName(child)}」的${label}` : label;
        if (window.confirm(`在当前空位补录${desc}吗？`)) {
          void store.addQuickRelation(childPersonId, "parents");
        }
      },
    });
    rendererRef.current = renderer;

    return () => {
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!rendererRef.current || !layout) return;
    rendererRef.current.render(layout, selectedPersonId);
  }, [layout, selectedPersonId]);

  useEffect(() => {
    const timer = window.setTimeout(() => rendererRef.current?.fitToView(false), 30);
    return () => window.clearTimeout(timer);
  }, [maxGenerations, spanDegrees, focalPersonId]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[var(--bg-canvas)]">
      <svg
        ref={svgRef}
        data-export-canvas="fan"
        className="block h-full w-full select-none"
        aria-label="扇形祖先图"
      />

      <div className="pointer-events-none absolute left-5 top-4 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)]/90 px-3 py-1 text-[11px] text-[var(--ink-secondary)] shadow-sm backdrop-blur-sm">
        左半扇为父系 · 右半扇为母系 · 点击虚线空位可直接补录祖先 · 双击切换中心焦点
      </div>

      <div className="absolute bottom-5 left-5 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]/95 px-2.5 py-1.5 text-xs shadow-[var(--shadow-float)] backdrop-blur-sm">
        <div className="flex items-center gap-1">
          <span className="text-[11px] text-[var(--ink-muted)]">代数</span>
          {[5, 6, 7, 8].map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setMaxGenerations(g)}
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                maxGenerations === g
                  ? "bg-[var(--accent-vermilion)] text-[#FAF8F5]"
                  : "text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
              }`}
            >
              {g}世
            </button>
          ))}
        </div>

        <div className="h-4 w-px bg-[var(--border-subtle)]" />

        <div className="flex items-center gap-1">
          {[180, 240, 360].map((deg) => (
            <button
              key={deg}
              type="button"
              onClick={() => setSpanDegrees(deg)}
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                spanDegrees === deg
                  ? "bg-[var(--accent-indigo)] text-white"
                  : "text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
              }`}
            >
              {deg}°
            </button>
          ))}
        </div>

        <div className="h-4 w-px bg-[var(--border-subtle)]" />

        <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--ink-secondary)]">
          <input
            type="checkbox"
            checked={showAllEmptySlots}
            onChange={(e) => setShowAllEmptySlots(e.target.checked)}
            className="accent-[var(--accent-vermilion)]"
          />
          <span>显示全部空位</span>
        </label>

        <button
          type="button"
          onClick={() => rendererRef.current?.fitToView(true)}
          className="rounded-lg p-1 text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
          title="适应居中"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
