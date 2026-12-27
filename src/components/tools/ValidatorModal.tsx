import { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  RefreshCw,
} from "lucide-react";

import type { ValidationSeverity } from "../../types/ipc";
import { fullName } from "../../lib/dateFormat";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { useUiStore } from "../../store/useUiStore";
import { Modal } from "../common/Modal";

export function ValidatorModal() {
  const open = useUiStore((s) => s.validatorModalOpen);
  const setOpen = useUiStore((s) => s.setValidatorModalOpen);

  const graph = useGenealogyStore((s) => s.graph);
  const report = useGenealogyStore((s) => s.validationReport);
  const runValidation = useGenealogyStore((s) => s.runValidation);
  const selectPerson = useGenealogyStore((s) => s.selectPerson);

  const [filter, setFilter] = useState<ValidationSeverity | "all">("all");
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    if (!open) return;
    setScanning(true);
    void runValidation().finally(() => setScanning(false));
  }, [open, runValidation]);

  const personMap = new Map(
    (graph?.persons ?? []).map((p) => [p.id, p])
  );

  const issues = (report?.issues ?? []).filter(
    (i) => filter === "all" || i.severity === filter
  );

  const handleRescan = async () => {
    setScanning(true);
    await runValidation();
    setScanning(false);
  };

  const inspectPerson = (pid: string) => {
    setOpen(false);
    selectPerson(pid, true);
  };

  return (
    <Modal
      open={open}
      title="族谱数据一致性体检"
      subtitle="自动扫描生卒冲突、生育年龄异常、循环血缘、字辈错配与世代断层"
      onClose={() => setOpen(false)}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs">
            {(
              [
                { id: "all", label: `全部 (${report?.totalIssues ?? 0})` },
                { id: "error", label: `错误 (${report?.errorCount ?? 0})` },
                { id: "warning", label: `警告 (${report?.warningCount ?? 0})` },
                { id: "info", label: `提示 (${report?.infoCount ?? 0})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilter(pill.id)}
                className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                  filter === pill.id
                    ? "border-[var(--accent-vermilion)] bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)]"
                    : "border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleRescan()}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1 text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} />
            重新扫描
          </button>
        </div>

        {issues.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-strong)] py-10 text-center">
            <CheckCircle2 className="mb-2 h-7 w-7 text-[var(--accent-indigo)]" />
            <p className="font-serif-archival text-sm font-semibold text-[var(--ink-primary)]">
              当前筛选下未发现异常
            </p>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              族谱逻辑与世代关系保持一致
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {issues.map((issue) => {
              const Icon =
                issue.severity === "error"
                  ? AlertCircle
                  : issue.severity === "warning"
                    ? AlertTriangle
                    : Info;
              const tone =
                issue.severity === "error"
                  ? "text-[var(--accent-vermilion)] border-[var(--accent-vermilion)]/35 bg-[var(--accent-vermilion-soft)]/30"
                  : issue.severity === "warning"
                    ? "text-amber-700 dark:text-amber-300 border-amber-500/35 bg-amber-500/10"
                    : "text-[var(--accent-indigo)] border-[var(--accent-indigo)]/30 bg-[var(--accent-indigo-soft)]/30";

              return (
                <div
                  key={issue.id}
                  className={`rounded-xl border p-3.5 text-xs ${tone}`}
                >
                  <div className="flex items-start gap-2.5">
                    <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--ink-primary)]">
                          {issue.title}
                        </span>
                        <span className="font-mono text-[10px] opacity-70">
                          {issue.code}
                        </span>
                      </div>
                      <p className="mt-1 leading-relaxed text-[var(--ink-secondary)]">
                        {issue.message}
                      </p>
                      {issue.personIds.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {issue.personIds.map((pid) => {
                            const p = personMap.get(pid);
                            if (!p) return null;
                            return (
                              <button
                                key={pid}
                                type="button"
                                onClick={() => inspectPerson(pid)}
                                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-0.5 font-serif-archival text-[11px] text-[var(--ink-primary)] hover:border-[var(--accent-vermilion)] hover:text-[var(--accent-vermilion)]"
                              >
                                定位 {fullName(p)}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
