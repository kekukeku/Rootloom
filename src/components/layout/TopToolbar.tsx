import { useState } from "react";
import {
  BookOpen,
  CalendarClock,
  ChevronDown,
  Cloud,
  Download,
  FilePlus2,
  GitBranch,
  Moon,
  RotateCcw,
  ScrollText,
  Search,
  Settings2,
  ShieldCheck,
  Sun,
  UserPlus,
  UsersRound,
} from "lucide-react";

import { useGenealogyStore } from "../../store/useGenealogyStore";
import { type ActiveView, useUiStore } from "../../store/useUiStore";
import { isBrowserMode } from "../../lib/ipc";

const VIEW_TABS: Array<{ id: ActiveView; label: string; icon: typeof GitBranch }> = [
  { id: "tree", label: "世系图", icon: GitBranch },
  { id: "fan", label: "扇形图", icon: BookOpen },
  { id: "traditional", label: "谱表", icon: ScrollText },
  { id: "timeline", label: "时间轴", icon: CalendarClock },
];

export function TopToolbar() {
  const meta = useGenealogyStore((s) => s.graph?.meta ?? null);
  const personCount = useGenealogyStore((s) => s.graph?.persons.length ?? 0);
  const validationReport = useGenealogyStore((s) => s.validationReport);
  const syncStatus = useGenealogyStore((s) => s.syncStatus);
  const syncing = useGenealogyStore((s) => s.syncing);
  const pendingConflicts = useGenealogyStore((s) => s.pendingConflicts);
  const createPerson = useGenealogyStore((s) => s.createPerson);
  const resetWithSample = useGenealogyStore((s) => s.resetWithSample);

  const theme = useUiStore((s) => s.theme);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const activeView = useUiStore((s) => s.activeView);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const setSearchOpen = useUiStore((s) => s.setSearchOpen);
  const setWorkspaceModal = useUiStore((s) => s.setWorkspaceModal);
  const setKinshipModalOpen = useUiStore((s) => s.setKinshipModalOpen);
  const setValidatorModalOpen = useUiStore((s) => s.setValidatorModalOpen);
  const setIoModalOpen = useUiStore((s) => s.setIoModalOpen);
  const setSyncModalOpen = useUiStore((s) => s.setSyncModalOpen);

  const pendingOps = syncStatus?.pendingOps ?? 0;
  const syncDotClass =
    pendingConflicts.length > 0
      ? "bg-[var(--accent-vermilion)]"
      : syncing
        ? "bg-amber-500 animate-pulse"
        : pendingOps > 0
          ? "bg-amber-500"
          : "bg-[var(--accent-indigo)]";
  const syncLabel =
    pendingConflicts.length > 0
      ? `冲突 ${pendingConflicts.length}`
      : syncing
        ? "同步中"
        : pendingOps > 0
          ? `待同步 ${pendingOps}`
          : "同步";

  const issueBadge =
    (validationReport?.errorCount ?? 0) + (validationReport?.warningCount ?? 0);

  const [menuOpen, setMenuOpen] = useState(false);

  const handleQuickAddRoot = () => {
    void createPerson({
      surname: meta?.familyName.slice(-1) === "氏" ? meta.familyName.slice(-2, -1) : "",
      givenName: "新人物",
      gender: "U",
      generationNum: 1,
      isLiving: true,
    });
  };

  return (
    <header className="relative z-30 flex h-13 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4">
      {/* Left: Brand & Genealogy Selector */}
      <div className="flex items-center gap-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-vermilion)] text-sm font-bold text-[#FAF8F5] shadow-sm font-serif-archival">
          溯
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-2 rounded-lg px-2 py-1 text-left transition hover:bg-[var(--bg-elevated)]"
          >
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-serif-archival text-sm font-semibold text-[var(--ink-primary)]">
                  {meta?.familyName || "溯脉 · Rootloom"}
                </span>
                {meta?.hallName && (
                  <span className="rounded bg-[var(--accent-vermilion-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-vermilion)]">
                    {meta.hallName}
                  </span>
                )}
              </div>
              <div className="text-[10px] text-[var(--ink-muted)]">
                {personCount} 位成员{meta?.ancestralHome ? ` · ${meta.ancestralHome}` : ""}
              </div>
            </div>
            <ChevronDown className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
          </button>

          {menuOpen && (
            <>
              <div
                className="fixed inset-0 z-10"
                onClick={() => setMenuOpen(false)}
              />
              <div className="absolute left-0 top-full z-20 mt-1.5 w-56 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-1.5 shadow-[var(--shadow-float)]">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setWorkspaceModal("meta");
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]"
                >
                  <Settings2 className="h-3.5 w-3.5 text-[var(--ink-secondary)]" />
                  族谱堂号与字辈诗设置
                </button>
                {!isBrowserMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setWorkspaceModal("blank");
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]"
                  >
                    <FilePlus2 className="h-3.5 w-3.5 text-[var(--ink-secondary)]" />
                    新建空白族谱
                  </button>
                )}
                {!isBrowserMode && (
                  <>
                    <div className="my-1 border-t border-[var(--border-subtle)]" />
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        if (window.confirm("确定重置当前数据并重新载入「江南林氏 · 崇本堂」示例族谱吗？")) {
                          void resetWithSample();
                        }
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs text-[var(--accent-vermilion)] hover:bg-[var(--accent-vermilion-soft)]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      恢复示例家族数据
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Center: View Switcher */}
      <nav className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
        {VIEW_TABS.map(({ id, label, icon: Icon }) => {
          const active = activeView === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveView(id)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? "bg-[var(--bg-card)] text-[var(--ink-primary)] shadow-sm"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Right: Tools, Search, Add, Theme, Local Status */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setKinshipModalOpen(true)}
          className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-1.5 text-xs text-[var(--ink-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
          title="亲属称谓计算器"
        >
          <UsersRound className="h-3.5 w-3.5" />
          <span>称谓</span>
        </button>

        <button
          type="button"
          onClick={() => setValidatorModalOpen(true)}
          className="relative flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-1.5 text-xs text-[var(--ink-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
          title="数据一致性体检"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>体检</span>
          {issueBadge > 0 && (
            <span
              className={`rounded-full px-1 text-[10px] font-semibold text-white ${
                (validationReport?.errorCount ?? 0) > 0
                  ? "bg-[var(--accent-vermilion)]"
                  : "bg-amber-600"
              }`}
            >
              {issueBadge}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setIoModalOpen(true)}
          className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-1.5 text-xs text-[var(--ink-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
          title="GEDCOM 导入导出与快照备份"
        >
          <Download className="h-3.5 w-3.5" />
          <span>互通</span>
        </button>

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1.5 text-xs text-[var(--ink-muted)] transition hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
        >
          <Search className="h-3.5 w-3.5" />
          <kbd className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium">
            ⌘K
          </kbd>
        </button>

        <button
          type="button"
          onClick={handleQuickAddRoot}
          className="flex items-center gap-1.5 rounded-lg bg-[var(--accent-vermilion)] px-2.5 py-1.5 text-xs font-medium text-[#FAF8F5] transition hover:opacity-90"
          title="新增独立人物"
        >
          <UserPlus className="h-3.5 w-3.5" />
          <span>新增</span>
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
          title={theme === "light" ? "切换深色模式" : "切换宣纸浅色"}
        >
          {theme === "light" ? (
            <Moon className="h-3.5 w-3.5" />
          ) : (
            <Sun className="h-3.5 w-3.5" />
          )}
        </button>

        {isBrowserMode ? (
          <span
            className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--ink-muted)]"
            title="浏览器示范版仅使用内置虚构数据，编辑保存在此浏览器分页内，不连接云端。"
          >
            虚构示范 · 无云同步
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setSyncModalOpen(true)}
            className="flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 text-[11px] text-[var(--ink-secondary)] transition hover:border-[var(--accent-indigo)] hover:text-[var(--ink-primary)]"
            title="打开多云同步配置中心（BYOS）"
          >
            <span className={`h-2 w-2 rounded-full ${syncDotClass}`} />
            <Cloud className="h-3 w-3" />
            <span>{syncLabel}</span>
          </button>
        )}
      </div>
    </header>
  );
}
