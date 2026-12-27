import { useMemo, useState } from "react";
import { Printer } from "lucide-react";

import {
  buildLineageTree,
  buildOuyangPages,
  findDefaultRootId,
  type TraditionalNode,
} from "../../lib/traditionalLayout";
import { formatLifespan, fullName } from "../../lib/dateFormat";
import { formatTextScript, type ScriptMode } from "../../lib/traditionalChinese";
import { useGenealogyStore } from "../../store/useGenealogyStore";

type ChartStyle = "ouyang" | "su";

function SuNodeRow({
  node,
  script,
  depth,
  onSelect,
}: {
  node: TraditionalNode;
  script: ScriptMode;
  depth: number;
  onSelect: (id: string) => void;
}) {
  const t = (s: string) => formatTextScript(s, script);
  const relBadge =
    node.relationFromParent === "heir_in"
      ? t("嗣")
      : node.relationFromParent === "adopted"
        ? t("养")
        : node.relationFromParent === "heir_out"
          ? t("出继")
          : null;

  return (
    <div className={depth > 0 ? "relative ml-7 border-l border-[var(--border-strong)] pl-5" : ""}>
      {depth > 0 && (
        <span
          aria-hidden
          className="absolute left-0 top-5 h-px w-5 bg-[var(--border-strong)]"
        />
      )}

      <div
        onClick={() => onSelect(node.person.id)}
        className="mb-3 cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-2.5 transition hover:border-[var(--accent-vermilion)]"
      >
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="rounded bg-[var(--accent-vermilion-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-vermilion)]">
            {t(`第${node.generation}世`)}
            {node.person.generationChar ? `·${t(node.person.generationChar)}` : ""}
          </span>
          <span className="font-serif-archival text-base font-bold text-[var(--ink-primary)]">
            {t(fullName(node.person))}
          </span>
          {node.person.courtesyName && (
            <span className="text-xs text-[var(--ink-secondary)]">
              {t(`字${node.person.courtesyName}`)}
            </span>
          )}
          {relBadge && (
            <span className="rounded border border-[var(--accent-indigo)]/40 px-1 text-[10px] text-[var(--accent-indigo)]">
              {relBadge}
            </span>
          )}
          <span className="text-[11px] text-[var(--ink-muted)]">
            {t(formatLifespan(node.person))}
          </span>
          {node.spouses.length > 0 && (
            <span className="text-[11px] text-[var(--accent-indigo)]">
              {t("配 ")}{node.spouses.map((sp) => t(fullName(sp))).join(t("、"))}
            </span>
          )}
        </div>
        {node.person.bioMarkdown && (
          <p className="mt-1 line-clamp-2 font-serif-archival text-xs leading-relaxed text-[var(--ink-secondary)]">
            {t(node.person.bioMarkdown)}
          </p>
        )}
      </div>

      {node.children.length > 0 && (
        <div>
          {node.children.map((ch) => (
            <SuNodeRow
              key={ch.person.id}
              node={ch}
              script={script}
              depth={depth + 1}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function TraditionalChartView() {
  const graph = useGenealogyStore((s) => s.graph);
  const focalPersonId = useGenealogyStore((s) => s.focalPersonId);
  const selectPerson = useGenealogyStore((s) => s.selectPerson);

  const [style, setStyle] = useState<ChartStyle>("ouyang");
  const [script, setScript] = useState<ScriptMode>("simplified");
  const [customRootId, setCustomRootId] = useState<string | null>(null);

  const t = (s: string) => formatTextScript(s, script);

  const defaultRootId = useMemo(
    () => (graph ? findDefaultRootId(graph, focalPersonId) : null),
    [graph, focalPersonId]
  );

  const rootId =
    customRootId && graph?.persons.some((p) => p.id === customRootId)
      ? customRootId
      : defaultRootId;

  const tree = useMemo(
    () => (graph ? buildLineageTree(graph, rootId) : null),
    [graph, rootId]
  );

  const ouyangPages = useMemo(
    () => (tree ? buildOuyangPages(tree) : []),
    [tree]
  );

  if (!graph) return null;

  const sortedPersons = [...graph.persons].sort(
    (a, b) => (a.generationNum ?? 999) - (b.generationNum ?? 999)
  );

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Control strip (hidden on print) */}
      <div className="print-hide flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg bg-[var(--bg-elevated)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setStyle("ouyang")}
              className={`rounded-md px-3 py-1 font-medium transition ${
                style === "ouyang"
                  ? "bg-[var(--bg-card)] text-[var(--ink-primary)] shadow-sm"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              欧式 · 五世横行表
            </button>
            <button
              type="button"
              onClick={() => setStyle("su")}
              className={`rounded-md px-3 py-1 font-medium transition ${
                style === "su"
                  ? "bg-[var(--bg-card)] text-[var(--ink-primary)] shadow-sm"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              苏式 · 垂珠体
            </button>
          </div>

          <select
            className="archival-input w-44 py-1 text-xs"
            value={rootId ?? ""}
            onChange={(e) => setCustomRootId(e.target.value || null)}
            aria-label="选择谱表始祖"
          >
            {sortedPersons.map((p) => (
              <option key={p.id} value={p.id}>
                始祖：{fullName(p)}
                {p.generationNum !== null ? ` (${p.generationNum}世)` : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-lg bg-[var(--bg-elevated)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setScript("simplified")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                script === "simplified"
                  ? "bg-[var(--bg-card)] text-[var(--ink-primary)] shadow-sm"
                  : "text-[var(--ink-muted)]"
              }`}
            >
              简体
            </button>
            <button
              type="button"
              onClick={() => setScript("traditional")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                script === "traditional"
                  ? "bg-[var(--bg-card)] text-[var(--ink-primary)] shadow-sm"
                  : "text-[var(--ink-muted)]"
              }`}
            >
              繁體
            </button>
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-vermilion)] px-3 py-1.5 text-xs font-medium text-[#FAF8F5] hover:opacity-90"
          >
            <Printer className="h-3.5 w-3.5" />
            打印 / 导出 PDF
          </button>
        </div>
      </div>

      {/* Scrollable archival sheet area */}
      <div className="print-sheet-container flex-1 overflow-y-auto p-6">
        {!tree ? (
          <div className="py-16 text-center text-sm text-[var(--ink-muted)]">
            暂无可排版的世系数据
          </div>
        ) : style === "ouyang" ? (
          <div className="mx-auto max-w-5xl space-y-8">
            {ouyangPages.map((page) => (
              <section
                key={page.pageIndex}
                className="print-page overflow-hidden rounded-xl border-2 border-[var(--accent-vermilion)]/55 bg-[var(--bg-card)] shadow-[var(--shadow-card)]"
              >
                {/* Book header */}
                <div className="flex items-center justify-between border-b border-[var(--accent-vermilion)]/40 bg-[var(--bg-elevated)]/60 px-6 py-3 font-serif-archival">
                  <span className="text-xs text-[var(--accent-vermilion)]">
                    {t(graph.meta.hallName || "宗谱世表")}
                  </span>
                  <h2 className="text-lg font-bold tracking-widest text-[var(--ink-primary)]">
                    {t(`${graph.meta.familyName}世系表`)}
                  </h2>
                  <span className="text-xs text-[var(--ink-secondary)]">
                    {t(`第${page.startGeneration}至${page.endGeneration}世`)}
                  </span>
                </div>

                {/* Column header (5 generations) */}
                <div className="grid grid-cols-5 border-b border-[var(--accent-vermilion)]/35 bg-[var(--accent-vermilion-soft)]/50 text-center font-serif-archival text-xs font-semibold text-[var(--accent-vermilion)]">
                  {page.generations.map((g) => (
                    <div
                      key={g}
                      className="border-r border-[var(--accent-vermilion)]/25 py-2 last:border-r-0"
                    >
                      {t(`第${g}世`)}
                    </div>
                  ))}
                </div>

                {/* Ouyang CSS Grid */}
                <div
                  className="grid grid-cols-5"
                  style={{
                    gridTemplateRows: `repeat(${page.rowCount}, minmax(88px, auto))`,
                  }}
                >
                  {page.cells.map((cell) => {
                    const p = cell.node.person;
                    return (
                      <div
                        key={`${page.pageIndex}-${p.id}`}
                        onClick={() => selectPerson(p.id, true)}
                        style={{
                          gridColumn: `${cell.colIndex + 1} / span 1`,
                          gridRow: `${cell.rowStart + 1} / span ${cell.rowSpan}`,
                        }}
                        className="cursor-pointer border-b border-r border-[var(--border-subtle)] p-3 font-serif-archival transition hover:bg-[var(--accent-vermilion-soft)]/35"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-base font-bold text-[var(--ink-primary)]">
                            {t(fullName(p))}
                          </span>
                          {cell.continuedFromPrev && (
                            <span className="rounded bg-[var(--bg-elevated)] px-1 py-0.5 text-[9px] text-[var(--ink-muted)]">
                              {t("承前表")}
                            </span>
                          )}
                          {cell.continuesToNext && (
                            <span className="rounded bg-[var(--accent-indigo-soft)] px-1 py-0.5 text-[9px] text-[var(--accent-indigo)]">
                              {t("转下表")}
                            </span>
                          )}
                        </div>
                        {p.courtesyName && (
                          <div className="mt-0.5 text-[11px] text-[var(--ink-secondary)]">
                            {t(`字${p.courtesyName}`)}
                          </div>
                        )}
                        {cell.node.relationFromParent === "heir_in" && (
                          <div className="mt-0.5 text-[10px] text-[var(--accent-indigo)]">
                            {t("（过继入嗣）")}
                          </div>
                        )}
                        {cell.node.spouses.length > 0 && (
                          <div className="mt-1 text-[11px] text-[var(--ink-secondary)]">
                            {t("配 ")}{cell.node.spouses.map((sp) => t(fullName(sp))).join(t("、"))}
                          </div>
                        )}
                        <div className="mt-1 text-[10px] text-[var(--ink-muted)]">
                          {t(formatLifespan(p))}
                        </div>
                        {p.birthPlace && (
                          <div className="mt-0.5 text-[10px] text-[var(--ink-muted)]">
                            {t(p.birthPlace)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="mx-auto max-w-4xl rounded-xl border-2 border-[var(--accent-vermilion)]/55 bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)]">
            <div className="mb-5 border-b border-[var(--accent-vermilion)]/35 pb-3 text-center font-serif-archival">
              <div className="text-xs tracking-widest text-[var(--accent-vermilion)]">
                {t(graph.meta.hallName || "宗谱垂珠图")}
              </div>
              <h2 className="mt-1 text-xl font-bold tracking-widest text-[var(--ink-primary)]">
                {t(`${graph.meta.familyName} · 苏式垂珠世系图`)}
              </h2>
            </div>
            <SuNodeRow
              node={tree}
              script={script}
              depth={0}
              onSelect={(id) => selectPerson(id, true)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
