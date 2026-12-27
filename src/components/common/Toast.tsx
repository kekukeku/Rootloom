import { useEffect } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

import { useGenealogyStore } from "../../store/useGenealogyStore";

export function Toast() {
  const toast = useGenealogyStore((s) => s.toast);
  const clearToast = useGenealogyStore((s) => s.clearToast);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => clearToast(), 3200);
    return () => window.clearTimeout(timer);
  }, [toast, clearToast]);

  if (!toast) return null;

  const Icon =
    toast.kind === "success"
      ? CheckCircle2
      : toast.kind === "error"
        ? AlertCircle
        : Info;

  const colorClass =
    toast.kind === "error"
      ? "text-[var(--accent-vermilion)]"
      : toast.kind === "success"
        ? "text-[var(--accent-indigo)]"
        : "text-[var(--ink-secondary)]";

  return (
    <div
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-2 text-sm shadow-[var(--shadow-float)]"
      role="status"
    >
      <Icon className={`h-4 w-4 shrink-0 ${colorClass}`} />
      <span className="text-[var(--ink-primary)]">{toast.text}</span>
      <button
        type="button"
        onClick={clearToast}
        className="ml-1 rounded-full p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
        aria-label="关闭提示"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
