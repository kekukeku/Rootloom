import { useEffect, useRef, useState } from "react";
import { CornerDownLeft, Search, X } from "lucide-react";

import type { SearchPersonResult } from "../../types/ipc";
import { formatLifespan, fullName } from "../../lib/dateFormat";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { useUiStore } from "../../store/useUiStore";
import { isBrowserMode } from "../../lib/ipc";

export function QuickSearchModal() {
  const open = useUiStore((s) => s.searchOpen);
  const setOpen = useUiStore((s) => s.setSearchOpen);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const searchPersons = useGenealogyStore((s) => s.searchPersons);
  const setFocalPerson = useGenealogyStore((s) => s.setFocalPerson);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchPersonResult[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!useUiStore.getState().searchOpen);
      } else if (e.key === "Escape" && useUiStore.getState().searchOpen) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setOpen]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const list = await searchPersons(query);
      if (!cancelled) {
        setResults(list);
        setActiveIndex(0);
      }
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, searchPersons]);

  if (!open) return null;

  const choose = (item: SearchPersonResult) => {
    setActiveView("tree");
    setFocalPerson(item.person.id, true);
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && results[activeIndex]) {
      e.preventDefault();
      choose(results[activeIndex]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 pt-20 p-4 backdrop-blur-[2px]"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-[var(--shadow-float)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--ink-muted)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              isBrowserMode
                ? "搜索姓名、别名、字号、字辈、房支、地点或传记关键词"
                : "搜索姓名、字号、字辈、地点或传记关键词（FTS5 全文检索）"
            }
            className="flex-1 bg-transparent text-sm text-[var(--ink-primary)] outline-none placeholder:text-[var(--ink-muted)]"
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-elevated)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-1.5">
          {results.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--ink-muted)]">
              未检索到匹配人物
            </div>
          ) : (
            results.map((item, idx) => (
              <button
                key={item.person.id}
                type="button"
                onClick={() => choose(item)}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition ${
                  idx === activeIndex
                    ? "bg-[var(--accent-vermilion-soft)]"
                    : "hover:bg-[var(--bg-elevated)]"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-serif-archival text-sm font-semibold text-[var(--ink-primary)]">
                      {fullName(item.person)}
                    </span>
                    {item.person.generationNum !== null && (
                      <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--accent-indigo)]">
                        {item.person.generationNum}世
                        {item.person.generationChar ? `·${item.person.generationChar}` : ""}
                      </span>
                    )}
                    <span className="text-[11px] text-[var(--ink-muted)]">
                      {formatLifespan(item.person)}
                    </span>
                  </div>
                  {item.snippet && (
                    <div className="mt-0.5 truncate text-[11px] text-[var(--ink-secondary)]">
                      {item.snippet}
                    </div>
                  )}
                </div>
                {idx === activeIndex && (
                  <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-[var(--accent-vermilion)]" />
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
