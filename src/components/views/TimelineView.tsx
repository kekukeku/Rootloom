import { useMemo, useState } from "react";
import { Baby, BookMarked, Heart, Search, Sparkles } from "lucide-react";

import { buildTimelineEntries, type TimelineCategory } from "../../lib/timeline";
import { fullName } from "../../lib/dateFormat";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { useUiStore } from "../../store/useUiStore";

const CAT_META: Record<
  TimelineCategory,
  { label: string; colorClass: string; icon: typeof Baby }
> = {
  birth: {
    label: "诞生",
    colorClass: "text-[var(--accent-indigo)] bg-[var(--accent-indigo-soft)]",
    icon: Baby,
  },
  death: {
    label: "逝世",
    colorClass: "text-[var(--ink-secondary)] bg-[var(--bg-elevated)]",
    icon: Sparkles,
  },
  marriage: {
    label: "婚姻",
    colorClass: "text-[var(--accent-vermilion)] bg-[var(--accent-vermilion-soft)]",
    icon: Heart,
  },
  event: {
    label: "大事记",
    colorClass: "text-[var(--accent-gold)] bg-amber-500/15",
    icon: BookMarked,
  },
};

export function TimelineView() {
  const graph = useGenealogyStore((s) => s.graph);
  const selectPerson = useGenealogyStore((s) => s.selectPerson);
  const setFocalPerson = useGenealogyStore((s) => s.setFocalPerson);
  const setActiveView = useUiStore((s) => s.setActiveView);

  const [branchFilter, setBranchFilter] = useState("");
  const [personFilter, setPersonFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<TimelineCategory | "ALL">("ALL");
  const [keyword, setKeyword] = useState("");

  const { dated, undated } = useMemo(
    () => (graph ? buildTimelineEntries(graph) : { dated: [], undated: [] }),
    [graph]
  );

  const branches = useMemo(() => {
    const s = new Set<string>();
    for (const p of graph?.persons ?? []) {
      if (p.branchName) s.add(p.branchName);
    }
    return Array.from(s).sort();
  }, [graph]);

  const personMap = useMemo(
    () => new Map((graph?.persons ?? []).map((p) => [p.id, p])),
    [graph]
  );

  const filterEntry = (entry: (typeof dated)[number]) => {
    if (categoryFilter !== "ALL" && entry.category !== categoryFilter) return false;
    if (branchFilter && !entry.branches.includes(branchFilter)) return false;
    if (personFilter && !entry.personIds.includes(personFilter)) return false;
    if (keyword.trim()) {
      const q = keyword.trim().toLowerCase();
      const hay = `${entry.title} ${entry.description} ${entry.place ?? ""} ${entry.sourceCitation ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };

  const filteredDated = dated.filter(filterEntry);
  const filteredUndated = undated.filter(filterEntry);

  const byDecade = useMemo(() => {
    const groups = new Map<string, typeof filteredDated>();
    for (const e of filteredDated) {
      const dec = e.year !== null ? `${Math.floor(e.year / 10) * 10}s` : "未详";
      const arr = groups.get(dec);
      if (arr) arr.push(e);
      else groups.set(dec, [e]);
    }
    return Array.from(groups.entries());
  }, [filteredDated]);

  if (!graph) return null;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-5 py-2.5 text-xs">
        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="筛选标题、地点或史料…"
            className="archival-input py-1 pl-8 text-xs"
          />
        </div>

        <select
          className="archival-input w-32 py-1 text-xs"
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
        >
          <option value="">全部房支</option>
          {branches.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>

        <select
          className="archival-input w-36 py-1 text-xs"
          value={personFilter}
          onChange={(e) => setPersonFilter(e.target.value)}
        >
          <option value="">全部人物</option>
          {graph.persons.map((p) => (
            <option key={p.id} value={p.id}>
              {fullName(p)}
            </option>
          ))}
        </select>

        <div className="flex items-center rounded-lg bg-[var(--bg-elevated)] p-0.5 text-[11px]">
          {(
            [
              { id: "ALL", label: "全部" },
              { id: "event", label: "大事记" },
              { id: "birth", label: "诞生" },
              { id: "marriage", label: "婚姻" },
              { id: "death", label: "逝世" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setCategoryFilter(item.id)}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                categoryFilter === item.id
                  ? "bg-[var(--bg-card)] text-[var(--ink-primary)] shadow-sm"
                  : "text-[var(--ink-muted)]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <span className="ml-auto text-[11px] text-[var(--ink-muted)]">
          共 {filteredDated.length + filteredUndated.length} 条记录
        </span>
      </div>

      {/* Timeline list */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-3xl space-y-8">
          {byDecade.length === 0 && filteredUndated.length === 0 ? (
            <div className="py-16 text-center text-xs text-[var(--ink-muted)]">
              没有符合筛选条件的时间轴记录
            </div>
          ) : (
            byDecade.map(([decade, entries]) => (
              <section key={decade}>
                <div className="mb-3 flex items-center gap-3">
                  <span className="rounded-full bg-[var(--accent-vermilion-soft)] px-3 py-0.5 font-serif-archival text-xs font-bold text-[var(--accent-vermilion)]">
                    {decade}
                  </span>
                  <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                </div>

                <div className="relative ml-3 space-y-3 border-l-2 border-[var(--border-subtle)] pl-6">
                  {entries.map((entry) => {
                    const meta = CAT_META[entry.category];
                    const Icon = meta.icon;
                    return (
                      <article
                        key={entry.id}
                        className="relative rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 shadow-sm"
                      >
                        <span
                          className={`absolute -left-[35px] top-4 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[var(--bg-canvas)] ${meta.colorClass}`}
                        >
                          <Icon className="h-3 w-3" />
                        </span>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <h3 className="font-serif-archival text-sm font-bold text-[var(--ink-primary)]">
                              {entry.title}
                            </h3>
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${meta.colorClass}`}>
                              {meta.label}
                            </span>
                          </div>
                          <span className="text-[11px] font-medium tabular-nums text-[var(--ink-muted)]">
                            {entry.dateLabel}
                          </span>
                        </div>

                        {entry.description && (
                          <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
                            {entry.description}
                          </p>
                        )}

                        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px]">
                          {entry.place && (
                            <span className="text-[var(--ink-muted)]">{entry.place}</span>
                          )}
                          {entry.sourceCitation && (
                            <span className="text-[var(--accent-indigo)]">
                              出处：{entry.sourceCitation}
                            </span>
                          )}
                          <div className="ml-auto flex flex-wrap gap-1.5">
                            {entry.personIds.map((pid) => {
                              const p = personMap.get(pid);
                              if (!p) return null;
                              return (
                                <button
                                  key={pid}
                                  type="button"
                                  onClick={() => selectPerson(pid, true)}
                                  onDoubleClick={() => {
                                    setActiveView("tree");
                                    setFocalPerson(pid, true);
                                  }}
                                  className="rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 font-serif-archival text-[var(--ink-primary)] hover:text-[var(--accent-vermilion)]"
                                  title="单击查看详情，双击定位至世系图"
                                >
                                  {fullName(p)}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
