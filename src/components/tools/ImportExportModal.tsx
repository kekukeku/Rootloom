import { useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  ArchiveRestore,
  FileArchive,
  FileDown,
  FileUp,
  Image as ImageIcon,
  Printer,
  ShieldAlert,
} from "lucide-react";

import { getBrowserIpc } from "../../lib/browserTransport";
import {
  renderSvgToPngBase64,
  serializeArchivalSvg,
  utf8ToBase64,
} from "../../lib/canvasExport";
import {
  clearAvatarCache,
  formatIpcError,
  ipc,
  isBrowserMode,
} from "../../lib/ipc";
import {
  downloadBase64,
  downloadText,
  fileToText,
  pickFiles,
} from "../../lib/browserFiles";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { useUiStore } from "../../store/useUiStore";
import { Modal } from "../common/Modal";

export function ImportExportModal() {
  const open = useUiStore((s) => s.ioModalOpen);
  const setOpen = useUiStore((s) => s.setIoModalOpen);
  const activeView = useUiStore((s) => s.activeView);
  const setActiveView = useUiStore((s) => s.setActiveView);

  const meta = useGenealogyStore((s) => s.graph?.meta ?? null);
  const loadGraph = useGenealogyStore((s) => s.loadGraph);
  const clearManualPositions = useGenealogyStore((s) => s.clearManualPositions);
  const showToast = useGenealogyStore((s) => s.showToast);

  const [replaceExisting, setReplaceExisting] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const defaultStem = meta?.familyName?.trim() || "rootloom-family";

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      showToast("error", formatIpcError(err));
    } finally {
      setBusy(null);
    }
  };

  const handleExportGed = () =>
    runAction("export-ged", async () => {
      if (isBrowserMode) {
        const text = await getBrowserIpc().exportGedcomText();
        downloadText(`${defaultStem}.ged`, text, "application/x-gedcom");
        const g = useGenealogyStore.getState().graph;
        showToast(
          "success",
          `已导出 GEDCOM 7.0（${g?.persons.length ?? 0} 人 / ${g?.families.length ?? 0} 家庭）`
        );
        return;
      }
      const target = await saveDialog({
        defaultPath: `${defaultStem}.ged`,
        filters: [{ name: "GEDCOM 7.0", extensions: ["ged"] }],
      });
      if (!target) return;
      const summary = await ipc.exportGedcomToPath(target);
      showToast(
        "success",
        `已导出 GEDCOM 7.0（${summary.personsImported} 人 / ${summary.familiesImported} 家庭）`
      );
    });

  const handleExportGdz = () =>
    runAction("export-gdz", async () => {
      if (isBrowserMode) {
        showToast("info", "浏览器示范版不提供 .gdz 含媒体包导出，请使用桌面版");
        return;
      }
      const target = await saveDialog({
        defaultPath: `${defaultStem}.gdz`,
        filters: [{ name: "GEDCOM 7.0 含媒体包", extensions: ["gdz"] }],
      });
      if (!target) return;
      const summary = await ipc.exportGdzToPath(target);
      showToast(
        "success",
        `已导出 .gdz（${summary.personsImported} 人 / ${summary.mediaImported} 媒体）`
      );
    });

  const handleImportGedOrGdz = () =>
    runAction("import-ged", async () => {
      if (isBrowserMode) {
        showToast(
          "info",
          "浏览器示范版暂不提供 GEDCOM/GDZ 导入，请使用桌面版或改用下方 JSON 快照恢复"
        );
        return;
      }
      const selected = await openDialog({
        multiple: false,
        filters: [
          { name: "GEDCOM 文件 (.ged / .gdz)", extensions: ["ged", "gdz"] },
        ],
      });
      if (!selected || Array.isArray(selected)) return;

      if (
        replaceExisting &&
        !window.confirm("当前为「替换现有族谱」模式，确定覆盖本地数据并导入该 GEDCOM 文件吗？")
      ) {
        return;
      }

      const lower = selected.toLowerCase();
      const summary = lower.endsWith(".gdz")
        ? await ipc.importGdzFromPath(selected, replaceExisting)
        : await ipc.importGedcomFromPath(selected, replaceExisting);
      if (replaceExisting) clearAvatarCache();
      await loadGraph(false);
      showToast(
        "success",
        `已导入 ${summary.format}：${summary.personsImported} 人 / ${summary.familiesImported} 家庭 / ${summary.eventsImported} 大事记`
      );
      setOpen(false);
    });

  const locateCanvasSvg = (): SVGSVGElement | null => {
    const selector =
      activeView === "fan"
        ? 'svg[data-export-canvas="fan"]'
        : 'svg[data-export-canvas="tree"]';
    return document.querySelector<SVGSVGElement>(selector);
  };

  const handleExportSvg = () =>
    runAction("export-svg", async () => {
      const svgEl = locateCanvasSvg();
      if (!svgEl) {
        showToast("info", "请先切换至「世系图」或「扇形图」视图再导出图像");
        return;
      }
      if (isBrowserMode) {
        const { svgMarkup } = serializeArchivalSvg(svgEl);
        const filename = `${defaultStem}-${activeView === "fan" ? "fan" : "tree"}.svg`;
        downloadText(filename, svgMarkup, "image/svg+xml");
        showToast("success", "已导出无损矢量 SVG");
        return;
      }
      const target = await saveDialog({
        defaultPath: `${defaultStem}-${activeView === "fan" ? "fan" : "tree"}.svg`,
        filters: [{ name: "SVG 矢量图", extensions: ["svg"] }],
      });
      if (!target) return;
      const { svgMarkup } = serializeArchivalSvg(svgEl);
      await ipc.writeBinaryFile(target, utf8ToBase64(svgMarkup));
      showToast("success", "已导出无损矢量 SVG");
    });

  const handleExportPng = () =>
    runAction("export-png", async () => {
      const svgEl = locateCanvasSvg();
      if (!svgEl) {
        showToast("info", "请先切换至「世系图」或「扇形图」视图再导出图像");
        return;
      }
      if (isBrowserMode) {
        const { svgMarkup, width, height } = serializeArchivalSvg(svgEl);
        const b64 = await renderSvgToPngBase64(svgMarkup, width, height, 3);
        const filename = `${defaultStem}-${activeView === "fan" ? "fan" : "tree"}.png`;
        downloadBase64(filename, b64, "image/png");
        showToast("success", "已导出 3× 高清 PNG 图像");
        return;
      }
      const target = await saveDialog({
        defaultPath: `${defaultStem}-${activeView === "fan" ? "fan" : "tree"}.png`,
        filters: [{ name: "高清 PNG 图像", extensions: ["png"] }],
      });
      if (!target) return;
      const { svgMarkup, width, height } = serializeArchivalSvg(svgEl);
      const b64 = await renderSvgToPngBase64(svgMarkup, width, height, 3);
      await ipc.writeBinaryFile(target, b64);
      showToast("success", "已导出 3× 高清 PNG 图像");
    });

  const handlePrintPdf = () => {
    setOpen(false);
    setActiveView("traditional");
    window.setTimeout(() => window.print(), 220);
  };

  const handleExportBackup = () =>
    runAction("backup", async () => {
      if (isBrowserMode) {
        const text = await getBrowserIpc().exportSnapshotJson();
        downloadText(
          `${defaultStem}.rootloom-synthetic.json`,
          text,
          "application/json"
        );
        const g = useGenealogyStore.getState().graph;
        showToast(
          "success",
          `已下载浏览器示范快照（${g?.persons.length ?? 0} 人 / ${g?.mediaAssets.length ?? 0} 媒体）；与桌面 .rootloom.zip 格式不同`
        );
        return;
      }
      const target = await saveDialog({
        defaultPath: `${defaultStem}.rootloom.zip`,
        filters: [{ name: "Rootloom 快照备份", extensions: ["zip"] }],
      });
      if (!target) return;
      const summary = await ipc.exportSnapshotZip(target);
      showToast(
        "success",
        `已创建完整快照备份（${summary.personCount} 人 / ${summary.mediaCount} 媒体，${Math.max(1, Math.round(summary.sizeBytes / 1024))} KB）`
      );
    });

  const handleRestoreBackup = () =>
    runAction("restore", async () => {
      if (isBrowserMode) {
        const [file] = await pickFiles(".json,application/json");
        if (!file) return;
        if (
          !window.confirm(
            "从浏览器 JSON 快照恢复将覆盖当前分页内的虚构示范资料，确定继续吗？"
          )
        ) {
          return;
        }
        const text = await fileToText(file);
        const summary = await getBrowserIpc().restoreSnapshotJson(text);
        clearAvatarCache();
        clearManualPositions();
        await loadGraph(false);
        showToast(
          "success",
          `浏览器示范快照已恢复：${summary.personCount} 人 / ${summary.familyCount} 家庭 / ${summary.mediaCount} 媒体`
        );
        setOpen(false);
        return;
      }
      const selected = await openDialog({
        multiple: false,
        filters: [{ name: "Rootloom 快照备份", extensions: ["zip"] }],
      });
      if (!selected || Array.isArray(selected)) return;
      if (
        !window.confirm(
          "从快照恢复将校验 SHA-256 并覆盖当前本地族谱数据，确定继续吗？"
        )
      ) {
        return;
      }
      const summary = await ipc.restoreSnapshotZip(selected);
      clearAvatarCache();
      clearManualPositions();
      await loadGraph(false);
      showToast(
        "success",
        `快照已验证并恢复：${summary.personCount} 人 / ${summary.familyCount} 家庭 / ${summary.mediaCount} 媒体`
      );
      setOpen(false);
    });

  const isCanvasActive = activeView === "tree" || activeView === "fan";

  return (
    <Modal
      open={open}
      title={isBrowserMode ? "浏览器示范版数据导出" : "数据互通、导出与快照备份"}
      subtitle={
        isBrowserMode
          ? "文件在浏览器内选择与下载；仅含虚构示范资料，不读取任意桌面路径、不上传云端。"
          : "兼容 GEDCOM 7.0 / 5.5.1 国际标准，支持高清图像、谱表 PDF 与 SHA-256 校验快照"
      }
      onClose={() => setOpen(false)}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-5 text-xs">
        {/* Section 1: GEDCOM */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold text-[var(--ink-primary)]">
                GEDCOM 7.0 开放标准互通
              </h3>
              <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                保留中式字辈、农历与模糊日期、过继关系；导入兼容 GEDCOM 5.5.1
              </p>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--ink-secondary)]">
              <input
                type="checkbox"
                checked={replaceExisting}
                onChange={(e) => setReplaceExisting(e.target.checked)}
                className="accent-[var(--accent-vermilion)]"
              />
              <span>导入时替换当前族谱</span>
            </label>
          </div>

          <div className={`grid gap-2.5 ${isBrowserMode ? "grid-cols-1" : "grid-cols-3"}`}>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleExportGed()}
              className="flex flex-col items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-3 font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-vermilion)] disabled:opacity-50"
            >
              <FileDown className="h-4 w-4 text-[var(--accent-vermilion)]" />
              <span>导出 .ged</span>
            </button>

            {!isBrowserMode && (
              <>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleExportGdz()}
                  className="flex flex-col items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-3 font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-vermilion)] disabled:opacity-50"
                >
                  <FileArchive className="h-4 w-4 text-[var(--accent-indigo)]" />
                  <span>导出 .gdz 含媒体</span>
                </button>

                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleImportGedOrGdz()}
                  className="flex flex-col items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-3 font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-indigo)] disabled:opacity-50"
                >
                  <FileUp className="h-4 w-4 text-[var(--accent-indigo)]" />
                  <span>导入 .ged / .gdz</span>
                </button>
              </>
            )}
          </div>
          {isBrowserMode && (
            <p className="text-[11px] text-[var(--ink-muted)]">
              桌面版限定：.gdz 含媒体包导出、GEDCOM 5.5.1/7.0 导入。浏览器示范版仅支持导出 .ged 与下方 JSON 示范快照。
            </p>
          )}
        </section>

        {/* Section 2: Canvas & PDF */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-4 space-y-3">
          <div>
            <h3 className="font-semibold text-[var(--ink-primary)]">
              高清图像与打印级文档导出
            </h3>
            {!isCanvasActive && (
              <p className="mt-1 flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300">
                <ShieldAlert className="h-3.5 w-3.5" />
                当前不在交互画布视图，PNG/SVG 导出前请先切换至「世系图」或「扇形图」
              </p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleExportPng()}
              className="flex flex-col items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-3 font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-vermilion)] disabled:opacity-50"
            >
              <ImageIcon className="h-4 w-4 text-[var(--accent-vermilion)]" />
              <span>高清 PNG (3×)</span>
            </button>

            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleExportSvg()}
              className="flex flex-col items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-3 font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-indigo)] disabled:opacity-50"
            >
              <FileDown className="h-4 w-4 text-[var(--accent-indigo)]" />
              <span>无损矢量 SVG</span>
            </button>

            <button
              type="button"
              disabled={busy !== null}
              onClick={handlePrintPdf}
              className="flex flex-col items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-3 font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-vermilion)] disabled:opacity-50"
            >
              <Printer className="h-4 w-4 text-[var(--accent-gold)]" />
              <span>欧/苏式谱表 PDF</span>
            </button>
          </div>
        </section>

        {/* Section 3: Snapshot Backup */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-4 space-y-3">
          <div>
            <h3 className="font-semibold text-[var(--ink-primary)]">
              {isBrowserMode
                ? "浏览器示范快照（JSON，非桌面 .rootloom.zip）"
                : "本地完整快照备份（.rootloom.zip）"}
            </h3>
            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
              {isBrowserMode
                ? "仅供本示范分页下载与恢复虚构 JSON 资料；不含媒体二进制，不宣称与桌面 ZIP 快照互通。"
                : "包含规范 JSON 实体数据、SHA-256 完整性清单与内容寻址媒体附件（非原始 SQLite 二进制）"}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleExportBackup()}
              className="flex items-center justify-center gap-2 rounded-xl bg-[var(--accent-vermilion)] py-2.5 font-semibold text-[#FAF8F5] transition hover:opacity-90 disabled:opacity-50"
            >
              <FileArchive className="h-4 w-4" />
              <span>{isBrowserMode ? "下载 JSON 示范快照" : "一键备份快照"}</span>
            </button>

            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleRestoreBackup()}
              className="flex items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] py-2.5 font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-indigo)] disabled:opacity-50"
            >
              <ArchiveRestore className="h-4 w-4 text-[var(--accent-indigo)]" />
              <span>{isBrowserMode ? "从 JSON 快照恢复" : "从快照校验恢复"}</span>
            </button>
          </div>
        </section>
      </div>
    </Modal>
  );
}
