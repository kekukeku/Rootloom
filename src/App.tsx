import { useEffect } from "react";

import { useGenealogyStore } from "./store/useGenealogyStore";
import { useUiStore } from "./store/useUiStore";
import { TopToolbar } from "./components/layout/TopToolbar";
import { WorkspaceMenu } from "./components/layout/WorkspaceMenu";
import { QuickSearchModal } from "./components/layout/QuickSearchModal";
import { GenealogyCanvas } from "./components/canvas/GenealogyCanvas";
import { FanChartView } from "./components/views/FanChartView";
import { TraditionalChartView } from "./components/views/TraditionalChartView";
import { TimelineView } from "./components/views/TimelineView";
import { DetailDrawer } from "./components/drawer/DetailDrawer";
import { KinshipModal } from "./components/tools/KinshipModal";
import { ValidatorModal } from "./components/tools/ValidatorModal";
import { ImportExportModal } from "./components/tools/ImportExportModal";
import { SyncCenterModal } from "./components/tools/SyncCenterModal";
import { ConflictModal } from "./components/tools/ConflictModal";
import { Toast } from "./components/common/Toast";
import { isBrowserMode } from "./lib/ipc";

export function App() {
  const loadGraph = useGenealogyStore((s) => s.loadGraph);
  const loading = useGenealogyStore((s) => s.loading);
  const error = useGenealogyStore((s) => s.error);
  const activeView = useUiStore((s) => s.activeView);

  useEffect(() => {
    void loadGraph(false);
  }, [loadGraph]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-paper)]">
      <TopToolbar />

      <main className="relative flex flex-1 overflow-hidden">
        <div className="relative flex-1 overflow-hidden">
          {loading ? (
            <div className="flex h-full items-center justify-center text-sm text-[var(--ink-muted)]">
              {isBrowserMode ? "正在载入虚构示范族谱……" : "正在载入本地族谱档案……"}
            </div>
          ) : error ? (
            <div className="flex h-full items-center justify-center p-6">
              <div className="max-w-md rounded-2xl border border-[var(--accent-vermilion)]/40 bg-[var(--bg-card)] p-6 text-center shadow-[var(--shadow-card)]">
                <p className="font-serif-archival text-base font-semibold text-[var(--accent-vermilion)]">
                  {isBrowserMode ? "无法载入示范族谱" : "无法连接到本地 SQLite 引擎"}
                </p>
                <p className="mt-2 text-xs text-[var(--ink-secondary)]">{error}</p>
                <p className="mt-1 text-[11px] text-[var(--ink-muted)]">
                  {isBrowserMode
                    ? "此页面仅提供浏览器内的虚构示范数据，不会连接云端或桌面资料库。"
                    : "请通过 Tauri 桌面容器启动（`pnpm tauri dev`）。"}
                </p>
              </div>
            </div>
          ) : activeView === "tree" ? (
            <GenealogyCanvas />
          ) : activeView === "fan" ? (
            <FanChartView />
          ) : activeView === "traditional" ? (
            <TraditionalChartView />
          ) : (
            <TimelineView />
          )}
        </div>

        <DetailDrawer />
      </main>

      <QuickSearchModal />
      <WorkspaceMenu />
      <KinshipModal />
      <ValidatorModal />
      <ImportExportModal />
      {!isBrowserMode && <SyncCenterModal />}
      {!isBrowserMode && <ConflictModal />}
      <Toast />
    </div>
  );
}

export default App;
