import { useEffect, useState } from "react";
import { ArrowLeftRight, ArrowRight } from "lucide-react";

import type { KinshipResult } from "../../types/ipc";
import { fullName } from "../../lib/dateFormat";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { useUiStore } from "../../store/useUiStore";
import { Modal } from "../common/Modal";

export function KinshipModal() {
  const open = useUiStore((s) => s.kinshipModalOpen);
  const setOpen = useUiStore((s) => s.setKinshipModalOpen);
  const setActiveView = useUiStore((s) => s.setActiveView);

  const graph = useGenealogyStore((s) => s.graph);
  const focalPersonId = useGenealogyStore((s) => s.focalPersonId);
  const selectedPersonId = useGenealogyStore((s) => s.selectedPersonId);
  const computeKinship = useGenealogyStore((s) => s.computeKinship);
  const setFocalPerson = useGenealogyStore((s) => s.setFocalPerson);

  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [result, setResult] = useState<KinshipResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !graph || graph.persons.length === 0) return;
    const defaultFrom = selectedPersonId ?? focalPersonId ?? graph.persons[0].id;
    const defaultTo =
      graph.persons.find((p) => p.id !== defaultFrom)?.id ?? defaultFrom;
    setFromId(defaultFrom);
    setToId(defaultTo);
  }, [open, graph, selectedPersonId, focalPersonId]);

  useEffect(() => {
    if (!open || !fromId || !toId) return;
    let cancelled = false;
    setLoading(true);
    void computeKinship(fromId, toId).then((res) => {
      if (!cancelled) {
        setResult(res);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, fromId, toId, computeKinship]);

  if (!graph) return null;

  const sorted = [...graph.persons].sort(
    (a, b) => (a.generationNum ?? 999) - (b.generationNum ?? 999)
  );

  const handleSwap = () => {
    const a = fromId;
    setFromId(toId);
    setToId(a);
  };

  const jumpToPerson = (pid: string) => {
    setActiveView("tree");
    setFocalPerson(pid, true);
    setOpen(false);
  };

  return (
    <Modal
      open={open}
      title="亲属称谓计算器"
      subtitle="基于 Rust 后端最短路径图搜索（BFS），优先血缘路径并标示过继/收养"
      onClose={() => setOpen(false)}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
          <div>
            <label className="archival-label">人物甲（我方）</label>
            <select
              className="archival-input py-1.5 text-xs"
              value={fromId}
              onChange={(e) => setFromId(e.target.value)}
            >
              {sorted.map((p) => (
                <option key={p.id} value={p.id}>
                  {fullName(p)}
                  {p.generationNum !== null ? ` (${p.generationNum}世)` : ""}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleSwap}
            className="mb-0.5 flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:text-[var(--accent-vermilion)]"
            title="互换两人"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>

          <div>
            <label className="archival-label">人物乙（对方）</label>
            <select
              className="archival-input py-1.5 text-xs"
              value={toId}
              onChange={(e) => setToId(e.target.value)}
            >
              {sorted.map((p) => (
                <option key={p.id} value={p.id}>
                  {fullName(p)}
                  {p.generationNum !== null ? ` (${p.generationNum}世)` : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="py-8 text-center text-xs text-[var(--ink-muted)]">
            正在推算亲属路径…
          </div>
        ) : result ? (
          <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/45 p-4">
            <div className="grid grid-cols-2 gap-3 text-center">
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3">
                <div className="text-[10px] text-[var(--ink-muted)]">
                  {result.fromName} 称呼 {result.toName}
                </div>
                <div className="mt-1 font-serif-archival text-xl font-bold text-[var(--accent-vermilion)]">
                  {result.titleFromTo}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3">
                <div className="text-[10px] text-[var(--ink-muted)]">
                  {result.toName} 称呼 {result.fromName}
                </div>
                <div className="mt-1 font-serif-archival text-xl font-bold text-[var(--accent-indigo)]">
                  {result.titleToFrom}
                </div>
              </div>
            </div>

            <p className="text-center text-xs text-[var(--ink-secondary)]">
              {result.summary}
            </p>

            {result.connected && result.path.length > 0 && (
              <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                <div className="text-[11px] font-medium text-[var(--ink-muted)]">
                  关系路径（点击节点定位画布）
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => jumpToPerson(result.fromPersonId)}
                    className="rounded-md bg-[var(--bg-card)] px-2.5 py-1 font-serif-archival font-semibold text-[var(--ink-primary)] shadow-sm hover:text-[var(--accent-vermilion)]"
                  >
                    {result.fromName}
                  </button>
                  {result.path.map((step, idx) => (
                    <span
                      key={`${step.toPersonId}-${idx}`}
                      className="inline-flex items-center gap-1.5"
                    >
                      <span className="inline-flex items-center gap-0.5 rounded bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] text-[var(--accent-indigo)]">
                        <ArrowRight className="h-2.5 w-2.5" />
                        {step.relationLabel}
                        {step.isNonBiological ? "·嗣" : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => jumpToPerson(step.toPersonId)}
                        className="rounded-md bg-[var(--bg-card)] px-2.5 py-1 font-serif-archival font-semibold text-[var(--ink-primary)] shadow-sm hover:text-[var(--accent-vermilion)]"
                      >
                        {step.toPersonName}
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
