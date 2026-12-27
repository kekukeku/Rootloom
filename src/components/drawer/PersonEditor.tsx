import { useEffect, useState } from "react";
import { AlertTriangle, Save, Sparkles } from "lucide-react";

import type { FlexDate, Gender, GenealogyMeta, Person } from "../../types/domain";
import { suggestGenerationChar } from "../../lib/generation";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { FlexDatePicker } from "../common/FlexDatePicker";

interface PersonEditorProps {
  person: Person;
  meta: GenealogyMeta;
}

export function PersonEditor({ person, meta }: PersonEditorProps) {
  const updatePerson = useGenealogyStore((s) => s.updatePerson);

  const [surname, setSurname] = useState(person.surname);
  const [givenName, setGivenName] = useState(person.givenName);
  const [courtesyName, setCourtesyName] = useState(person.courtesyName ?? "");
  const [artName, setArtName] = useState(person.artName ?? "");
  const [gender, setGender] = useState<Gender>(person.gender);
  const [generationNum, setGenerationNum] = useState(
    person.generationNum !== null ? String(person.generationNum) : ""
  );
  const [generationChar, setGenerationChar] = useState(person.generationChar ?? "");
  const [branchName, setBranchName] = useState(person.branchName ?? "");
  const [isLiving, setIsLiving] = useState(person.isLiving);
  const [birthDate, setBirthDate] = useState<FlexDate | null>(person.birthDate);
  const [deathDate, setDeathDate] = useState<FlexDate | null>(person.deathDate);
  const [birthPlace, setBirthPlace] = useState(person.birthPlace ?? "");
  const [burialPlace, setBurialPlace] = useState(person.burialPlace ?? "");
  const [bioMarkdown, setBioMarkdown] = useState(person.bioMarkdown);

  useEffect(() => {
    setSurname(person.surname);
    setGivenName(person.givenName);
    setCourtesyName(person.courtesyName ?? "");
    setArtName(person.artName ?? "");
    setGender(person.gender);
    setGenerationNum(
      person.generationNum !== null ? String(person.generationNum) : ""
    );
    setGenerationChar(person.generationChar ?? "");
    setBranchName(person.branchName ?? "");
    setIsLiving(person.isLiving);
    setBirthDate(person.birthDate);
    setDeathDate(person.deathDate);
    setBirthPlace(person.birthPlace ?? "");
    setBurialPlace(person.burialPlace ?? "");
    setBioMarkdown(person.bioMarkdown);
  }, [person]);

  const parsedGenNum = generationNum.trim() ? Number(generationNum.trim()) : null;
  const suggestedChar = suggestGenerationChar(
    meta.generationPoem,
    meta.generationOffset,
    parsedGenNum
  );
  const hasGenMismatch =
    Boolean(suggestedChar) &&
    generationChar.trim().length > 0 &&
    generationChar.trim() !== suggestedChar;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    void updatePerson({
      id: person.id,
      surname: surname.trim(),
      givenName: givenName.trim(),
      courtesyName: courtesyName.trim() || null,
      artName: artName.trim() || null,
      gender,
      generationNum: parsedGenNum,
      generationChar: generationChar.trim() || null,
      branchName: branchName.trim() || null,
      isLiving,
      birthDate,
      deathDate,
      birthPlace: birthPlace.trim() || null,
      burialPlace: burialPlace.trim() || null,
      bioMarkdown,
    });
  };

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="archival-label">姓氏</label>
          <input
            className="archival-input font-serif-archival"
            value={surname}
            onChange={(e) => setSurname(e.target.value)}
          />
        </div>
        <div>
          <label className="archival-label">名</label>
          <input
            className="archival-input font-serif-archival"
            value={givenName}
            onChange={(e) => setGivenName(e.target.value)}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="archival-label">字</label>
          <input
            className="archival-input"
            value={courtesyName}
            onChange={(e) => setCourtesyName(e.target.value)}
            placeholder="如：润甫"
          />
        </div>
        <div>
          <label className="archival-label">号</label>
          <input
            className="archival-input"
            value={artName}
            onChange={(e) => setArtName(e.target.value)}
            placeholder="如：砚池"
          />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        <div>
          <label className="archival-label">性别</label>
          <select
            className="archival-input py-1.5 text-xs"
            value={gender}
            onChange={(e) => setGender(e.target.value as Gender)}
          >
            <option value="M">男</option>
            <option value="F">女</option>
            <option value="O">其他</option>
            <option value="U">未知</option>
          </select>
        </div>
        <div>
          <label className="archival-label">世代数</label>
          <input
            type="number"
            className="archival-input py-1.5 text-xs"
            value={generationNum}
            onChange={(e) => setGenerationNum(e.target.value)}
          />
        </div>
        <div>
          <label className="archival-label flex items-center justify-between">
            <span>字辈</span>
            {suggestedChar && suggestedChar !== generationChar && (
              <button
                type="button"
                onClick={() => setGenerationChar(suggestedChar)}
                className="inline-flex items-center gap-0.5 text-[10px] text-[var(--accent-vermilion)] hover:underline"
                title={`按字辈诗建议：${suggestedChar}`}
              >
                <Sparkles className="h-2.5 w-2.5" />
                「{suggestedChar}」
              </button>
            )}
          </label>
          <input
            className="archival-input py-1.5 text-xs font-serif-archival"
            value={generationChar}
            onChange={(e) => setGenerationChar(e.target.value)}
            placeholder={suggestedChar ?? "字"}
          />
        </div>
      </div>

      {hasGenMismatch && suggestedChar && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              第 {parsedGenNum} 世按字辈诗应为「{suggestedChar}」，当前为「{generationChar}」
            </span>
          </div>
          <button
            type="button"
            onClick={() => setGenerationChar(suggestedChar)}
            className="shrink-0 font-medium underline"
          >
            更正
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 items-end">
        <div>
          <label className="archival-label">房支 / 派系</label>
          <input
            className="archival-input py-1.5 text-xs"
            value={branchName}
            onChange={(e) => setBranchName(e.target.value)}
            placeholder="如：长房 / 二房"
          />
        </div>
        <label className="flex h-[34px] cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 text-xs text-[var(--ink-primary)]">
          <input
            type="checkbox"
            checked={isLiving}
            onChange={(e) => setIsLiving(e.target.checked)}
            className="accent-[var(--accent-indigo)]"
          />
          <span>在世</span>
        </label>
      </div>

      <FlexDatePicker
        label="出生日期"
        value={birthDate}
        onChange={setBirthDate}
      />
      {!isLiving && (
        <FlexDatePicker
          label="卒年日期"
          value={deathDate}
          onChange={setDeathDate}
        />
      )}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="archival-label">出生地</label>
          <input
            className="archival-input py-1.5 text-xs"
            value={birthPlace}
            onChange={(e) => setBirthPlace(e.target.value)}
          />
        </div>
        <div>
          <label className="archival-label">葬地 / 墓园</label>
          <input
            className="archival-input py-1.5 text-xs"
            value={burialPlace}
            onChange={(e) => setBurialPlace(e.target.value)}
          />
        </div>
      </div>

      <div>
        <label className="archival-label">生平传记（Markdown）</label>
        <textarea
          className="archival-input min-h-28 resize-y text-xs leading-relaxed"
          value={bioMarkdown}
          onChange={(e) => setBioMarkdown(e.target.value)}
          placeholder="记录生平事迹、学业经历、迁徙与家风故事……"
        />
      </div>

      <button
        type="submit"
        className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-vermilion)] py-2 text-xs font-semibold text-[#FAF8F5] shadow-sm transition hover:opacity-90"
      >
        <Save className="h-3.5 w-3.5" />
        保存人物档案
      </button>
    </form>
  );
}
