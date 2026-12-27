import { useEffect, useState } from "react";
import { GitMerge, Sparkles } from "lucide-react";

import type { ConflictResolution } from "../../types/sync";
import {
  buildLwwResolutions,
  conflictFieldKey,
  formatSyncTimestamp,
  groupConflictsByEntity,
} from "../../lib/syncHelpers";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { Modal } from "../common/Modal";

export function ConflictModal() {
  const conflicts = useGenealogyStore((s) => s.pendingConflicts);
  const syncing = useGenealogyStore((s) => s.syncing);
  const runSync = useGenealogyStore((s) => s.runSync);
  const clearPendingConflicts = useGenealogyStore((s) => s.clearPendingConflicts);

  const [choices, setChoices] = useState<Record<string, "local" | "remote">>({});

  useEffect(() => {
    const initial: Record<string, "local" | "remote"> = {};
    for (const c of conflicts) {
      initial[conflictFieldKey(c)] = c.recommended;
    }
    setChoices(initial);
  }, [conflicts]);

  if (conflicts.length === 0) return null;

  const groups = groupConflictsByEntity(conflicts);

  const applyLww = () => {
    const next: Record<string, "local" | "remote"> = {};
    for (const r of buildLwwResolutions(conflicts)) {
      next[conflictFieldKey(r)] = r.choice;
    }
    setChoices(next);
  };

  const handleSubmit = async () => {
    const resolutions: ConflictResolution[] = conflicts.map((c) => ({
      entityType: c.entityType,
      entityId: c.entityId,
      fieldName: c.fieldName,
      choice: choices[conflictFieldKey(c)] ?? c.recommended,
    }));
    await runSync(undefined, resolutions);
  };

  return (
    <Modal
      open={conflicts.length > 0}
      title="检测到多端字段级冲突"
      subtitle={`共 ${conflicts.length} 处并发修改需要确认，请选择每个字段要保留的版本`}
      onClose={clearPendingConflicts}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4 text-xs">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[var(--ink-secondary)]">
            <GitMerge className="h-3.5 w-3.5 text-[var(--accent-vermilion)]" />
            未冲突的字段将自动三方合并
          </span>
          <button
            type="button"
            onClick={applyLww}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink-primary)] hover:border-[var(--accent-vermilion)]"
          >
            <Sparkles className="h-3 w-3 text-[var(--accent-vermilion)]" />
            一键按最新时间 (LWW)
          </button>
        </div>

        <div className="space-y-3">
          {groups.map((group) => (
            <section
              key={group.key}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3.5 space-y-2.5"
            >
              <div className="font-serif-archival text-sm font-bold text-[var(--ink-primary)]">
                {group.entityLabel}
              </div>

              {group.items.map((item) => {
                const key = conflictFieldKey(item);
                const selected = choices[key] ?? item.recommended;
                return (
                  <div
                    key={key}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--ink-primary)]">
                        字段：{item.fieldLabel}
                      </span>
                      {item.baseValue !== null && (
                        <span className="text-[10px] text-[var(--ink-muted)]">
                          共同基线：{item.baseValue}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setChoices({ ...choices, [key]: "local" })}
                        className={`rounded-lg border p-2.5 text-left transition ${
                          selected === "local"
                            ? "border-[var(--accent-vermilion)] bg-[var(--accent-vermilion-soft)]"
                            : "border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]"
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-semibold text-[var(--accent-vermilion)]">
                            保留本地
                          </span>
                          <span className="text-[var(--ink-muted)]">
                            {formatSyncTimestamp(item.localUpdatedAt)}
                          </span>
                        </div>
                        <div className="mt-1 break-all font-medium text-[var(--ink-primary)]">
                          {item.localValue}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setChoices({ ...choices, [key]: "remote" })}
                        className={`rounded-lg border p-2.5 text-left transition ${
                          selected === "remote"
                            ? "border-[var(--accent-indigo)] bg-[var(--accent-indigo-soft)]"
                            : "border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]"
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-semibold text-[var(--accent-indigo)]">
                            采用云端
                          </span>
                          <span className="text-[var(--ink-muted)]">
                            {formatSyncTimestamp(item.remoteUpdatedAt)}
                          </span>
                        </div>
                        <div className="mt-1 break-all font-medium text-[var(--ink-primary)]">
                          {item.remoteValue}
                        </div>
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          ))}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={clearPendingConflicts}
            className="rounded-lg border border-[var(--border-subtle)] px-3.5 py-2 text-[var(--ink-secondary)]"
          >
            稍后处理
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSubmit()}
            className="rounded-lg bg-[var(--accent-vermilion)] px-4 py-2 font-semibold text-[#FAF8F5] hover:opacity-90 disabled:opacity-50"
          >
            {syncing ? "正在合并…" : "应用决策并完成同步"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
