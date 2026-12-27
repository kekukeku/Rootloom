import { useEffect, useState } from "react";

import { useGenealogyStore } from "../../store/useGenealogyStore";
import { useUiStore } from "../../store/useUiStore";
import { parsePoemChars } from "../../lib/generation";
import { Modal } from "../common/Modal";

export function WorkspaceMenu() {
  const modal = useUiStore((s) => s.workspaceModal);
  const setModal = useUiStore((s) => s.setWorkspaceModal);
  const meta = useGenealogyStore((s) => s.graph?.meta ?? null);
  const updateMeta = useGenealogyStore((s) => s.updateMeta);
  const createBlankGenealogy = useGenealogyStore((s) => s.createBlankGenealogy);

  const [familyName, setFamilyName] = useState("");
  const [hallName, setHallName] = useState("");
  const [ancestralHome, setAncestralHome] = useState("");
  const [generationPoem, setGenerationPoem] = useState("");
  const [generationOffset, setGenerationOffset] = useState(1);
  const [notes, setNotes] = useState("");

  const [founderSurname, setFounderSurname] = useState("");
  const [founderGivenName, setFounderGivenName] = useState("");

  useEffect(() => {
    if (modal === "meta" && meta) {
      setFamilyName(meta.familyName);
      setHallName(meta.hallName);
      setAncestralHome(meta.ancestralHome);
      setGenerationPoem(meta.generationPoem);
      setGenerationOffset(meta.generationOffset);
      setNotes(meta.notes);
    } else if (modal === "blank") {
      setFamilyName("");
      setHallName("");
      setAncestralHome("");
      setGenerationPoem("");
      setGenerationOffset(1);
      setFounderSurname("");
      setFounderGivenName("");
    }
  }, [modal, meta]);

  const poemChars = parsePoemChars(generationPoem);

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateMeta({
      familyName,
      hallName,
      ancestralHome,
      generationPoem,
      generationOffset,
      notes,
    });
    setModal("none");
  };

  const handleCreateBlank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!familyName.trim() || !founderSurname.trim() || !founderGivenName.trim()) {
      return;
    }
    await createBlankGenealogy({
      familyName: familyName.trim(),
      hallName: hallName.trim(),
      ancestralHome: ancestralHome.trim(),
      generationPoem: generationPoem.trim(),
      generationOffset,
      founderSurname: founderSurname.trim(),
      founderGivenName: founderGivenName.trim(),
    });
    setModal("none");
  };

  return (
    <>
      <Modal
        open={modal === "meta"}
        title="族谱元信息与字辈诗"
        subtitle="配置堂号、祖籍及辈分字派，新增下一代时自动匹配字辈"
        onClose={() => setModal("none")}
      >
        <form onSubmit={handleSaveMeta} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="archival-label">家族名称</label>
              <input
                className="archival-input"
                value={familyName}
                onChange={(e) => setFamilyName(e.target.value)}
                placeholder="如：江南林氏"
              />
            </div>
            <div>
              <label className="archival-label">堂号</label>
              <input
                className="archival-input"
                value={hallName}
                onChange={(e) => setHallName(e.target.value)}
                placeholder="如：崇本堂"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="archival-label">祖籍地望</label>
              <input
                className="archival-input"
                value={ancestralHome}
                onChange={(e) => setAncestralHome(e.target.value)}
                placeholder="如：江苏苏州吴县"
              />
            </div>
            <div>
              <label className="archival-label">起始世代号</label>
              <input
                type="number"
                className="archival-input"
                value={generationOffset}
                onChange={(e) => setGenerationOffset(Number(e.target.value) || 1)}
              />
            </div>
          </div>

          <div>
            <label className="archival-label">辈分字派诗</label>
            <input
              className="archival-input font-serif-archival"
              value={generationPoem}
              onChange={(e) => setGenerationPoem(e.target.value)}
              placeholder="如：德泽延绵世，忠孝传家远"
            />
            {poemChars.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {poemChars.map((ch, idx) => (
                  <span
                    key={`${ch}-${idx}`}
                    className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px]"
                  >
                    <span className="text-[var(--ink-muted)]">
                      {generationOffset + idx}世
                    </span>
                    <span className="font-serif-archival font-semibold text-[var(--accent-vermilion)]">
                      {ch}
                    </span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="archival-label">修谱说明 / 序言备注</label>
            <textarea
              className="archival-input min-h-20 resize-y"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModal("none")}
              className="rounded-lg border border-[var(--border-subtle)] px-4 py-1.5 text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[var(--accent-vermilion)] px-4 py-1.5 text-xs font-medium text-[#FAF8F5] hover:opacity-90"
            >
              保存设置
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={modal === "blank"}
        title="新建空白族谱"
        subtitle="将清空当前本地工作区数据并创建一位始迁祖（操作不可撤销）"
        onClose={() => setModal("none")}
      >
        <form onSubmit={handleCreateBlank} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="archival-label">家族名称 *</label>
              <input
                required
                className="archival-input"
                value={familyName}
                onChange={(e) => setFamilyName(e.target.value)}
                placeholder="如：苏州顾氏"
              />
            </div>
            <div>
              <label className="archival-label">堂号</label>
              <input
                className="archival-input"
                value={hallName}
                onChange={(e) => setHallName(e.target.value)}
                placeholder="如：瑞庆堂"
              />
            </div>
          </div>

          <div>
            <label className="archival-label">祖籍</label>
            <input
              className="archival-input"
              value={ancestralHome}
              onChange={(e) => setAncestralHome(e.target.value)}
              placeholder="如：江苏苏州"
            />
          </div>

          <div>
            <label className="archival-label">字辈诗（可选）</label>
            <input
              className="archival-input font-serif-archival"
              value={generationPoem}
              onChange={(e) => setGenerationPoem(e.target.value)}
              placeholder="如：仁义礼智信"
            />
          </div>

          <div className="grid grid-cols-2 gap-3 border-t border-[var(--border-subtle)] pt-3">
            <div>
              <label className="archival-label">始祖姓氏 *</label>
              <input
                required
                className="archival-input"
                value={founderSurname}
                onChange={(e) => setFounderSurname(e.target.value)}
                placeholder="如：顾"
              />
            </div>
            <div>
              <label className="archival-label">始祖名 *</label>
              <input
                required
                className="archival-input"
                value={founderGivenName}
                onChange={(e) => setFounderGivenName(e.target.value)}
                placeholder="如：明远"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModal("none")}
              className="rounded-lg border border-[var(--border-subtle)] px-4 py-1.5 text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[var(--accent-vermilion)] px-4 py-1.5 text-xs font-medium text-[#FAF8F5] hover:opacity-90"
            >
              创建族谱
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}
