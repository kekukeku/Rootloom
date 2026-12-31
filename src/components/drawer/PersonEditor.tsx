import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, ImagePlus, Save, Sparkles, Trash2, X } from "lucide-react";

import type { FlexDate, Gender, GenealogyMeta, Person } from "../../types/domain";
import type { UpdatePersonInput } from "../../types/ipc";
import { suggestGenerationChar } from "../../lib/generation";
import {
  formatIpcError,
  getAvatarDataUrl,
  getLifePhotoDataUrl,
  ipc,
  isBrowserMode,
} from "../../lib/ipc";
import { fileToDataUrl, pickFiles } from "../../lib/browserFiles";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { FlexDatePicker } from "../common/FlexDatePicker";

interface PersonEditorProps {
  person: Person;
  meta: GenealogyMeta;
}

const EXTRA_FIELDS = [
  { key: "foreignName1", label: "外文名1", group: "identity", placeholder: "如：Lin Dehuai" },
  { key: "foreignName2", label: "外文名2", group: "identity", placeholder: "" },
  { key: "alias", label: "别名", group: "identity", placeholder: "如：润甫 / 阿德" },
  { key: "currentResidence", label: "现居地", group: "residence", placeholder: "如：江苏苏州" },
  { key: "occupation", label: "职业", group: "career", placeholder: "如：中学教师" },
  { key: "organization", label: "单位", group: "career", placeholder: "如：苏州中学" },
  { key: "jobTitle", label: "职称", group: "career", placeholder: "如：高级教师" },
  { key: "highestEducation", label: "最高学历", group: "career", placeholder: "如：硕士" },
  { key: "almaMater", label: "毕业院校", group: "career", placeholder: "如：苏州大学" },
  { key: "phone1", label: "电话1", group: "contact", placeholder: "如：+86 138-0000-0000" },
  { key: "phone2", label: "电话2", group: "contact", placeholder: "如：0512-12345678" },
  { key: "email1", label: "电子信箱1", group: "contact", placeholder: "如：name@example.com" },
  { key: "email2", label: "电子信箱2", group: "contact", placeholder: "" },
  { key: "imAccount1", label: "即时通讯账号1", group: "contact", placeholder: "如：微信号 / QQ / WhatsApp" },
  { key: "imAccount2", label: "即时通讯账号2", group: "contact", placeholder: "" },
  { key: "imAccount3", label: "即时通讯账号3", group: "contact", placeholder: "" },
  { key: "socialUrl1", label: "社群网页1", group: "contact", placeholder: "如：https://..." },
  { key: "socialUrl2", label: "社群网页2", group: "contact", placeholder: "如：https://..." },
  { key: "bloodType", label: "血型", group: "traits", placeholder: "" },
  { key: "religion", label: "宗教信仰", group: "traits", placeholder: "如：佛教" },
  { key: "notes", label: "备注", group: "traits", placeholder: "其他需要记录的补充说明……" },
] as const;

type ExtraFieldKey = (typeof EXTRA_FIELDS)[number]["key"];

const CAREER_FIELDS = EXTRA_FIELDS.filter((f) => f.group === "career");
const CONTACT_FIELDS = EXTRA_FIELDS.filter((f) => f.group === "contact");
const BLOOD_TYPE_OPTIONS = ["A", "B", "AB", "O", "其他"];

function extraFromPerson(person: Person): Record<ExtraFieldKey, string> {
  const record = {} as Record<ExtraFieldKey, string>;
  for (const field of EXTRA_FIELDS) {
    record[field.key] = person[field.key] ?? "";
  }
  return record;
}

function sameFlexDate(a: FlexDate | null, b: FlexDate | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.calendar === b.calendar &&
    a.precision === b.precision &&
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.isLeapMonth === b.isLeapMonth &&
    a.endYear === b.endYear &&
    a.rawText === b.rawText
  );
}

export function PersonEditor({ person, meta }: PersonEditorProps) {
  const updatePerson = useGenealogyStore((s) => s.updatePerson);
  const showToast = useGenealogyStore((s) => s.showToast);

  const [surname, setSurname] = useState(person.surname);
  const [middleName, setMiddleName] = useState(person.middleName ?? "");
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
  const [extra, setExtra] = useState<Record<ExtraFieldKey, string>>(() =>
    extraFromPerson(person)
  );

  const [pendingAvatarPath, setPendingAvatarPath] = useState<string | null>(null);
  const [pendingAvatarDataUrl, setPendingAvatarDataUrl] = useState<string | null>(null);
  const [avatarRemoved, setAvatarRemoved] = useState(false);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const [existingAvatarUrl, setExistingAvatarUrl] = useState<string | null>(null);
  const [existingLifeHashes, setExistingLifeHashes] = useState<string[]>(
    person.lifePhotoHashes ?? []
  );
  const [pendingPhotos, setPendingPhotos] = useState<
    { path: string; previewUrl: string; dataUrl?: string }[]
  >([]);
  const [lifePhotoUrls, setLifePhotoUrls] = useState<Record<string, string>>({});
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  useEffect(() => {
    setSurname(person.surname);
    setMiddleName(person.middleName ?? "");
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
    setExtra(extraFromPerson(person));
    setPendingAvatarPath(null);
    setPendingAvatarDataUrl(null);
    setAvatarRemoved(false);
    setAvatarPreviewUrl(null);
    setExistingAvatarUrl(null);
    setExistingLifeHashes(person.lifePhotoHashes ?? []);
    setPendingPhotos([]);
    setLifePhotoUrls({});
    setLightboxUrl(null);
  }, [person.id, person.updatedAt]);

  useEffect(() => {
    let cancelled = false;
    for (const hash of person.lifePhotoHashes ?? []) {
      getLifePhotoDataUrl(hash)
        .then((url) => {
          if (cancelled) return;
          setLifePhotoUrls((prev) =>
            prev[hash] === url ? prev : { ...prev, [hash]: url }
          );
        })
        .catch(() => {
          // Leave missing photo as a loading placeholder.
        });
    }
    return () => {
      cancelled = true;
    };
  }, [person.id, person.updatedAt]);

  useEffect(() => {
    if (!lightboxUrl) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLightboxUrl(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxUrl]);

  useEffect(() => {
    let cancelled = false;
    if (!person.avatarAssetHash || avatarRemoved || pendingAvatarPath || pendingAvatarDataUrl) {
      setExistingAvatarUrl(null);
      return;
    }
    getAvatarDataUrl(person.avatarAssetHash)
      .then((url) => {
        if (!cancelled) setExistingAvatarUrl(url);
      })
      .catch(() => {
        if (!cancelled) setExistingAvatarUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [person.avatarAssetHash, person.updatedAt, avatarRemoved, pendingAvatarPath, pendingAvatarDataUrl]);

  const updateExtra = (key: ExtraFieldKey, value: string) => {
    setExtra((prev) => ({ ...prev, [key]: value }));
  };

  const handlePickAvatar = async () => {
    try {
      if (isBrowserMode) {
        const [file] = await pickFiles("image/png,image/jpeg,image/webp,image/gif");
        if (!file) return;
        if (file.size > 2 * 1024 * 1024) {
          showToast("error", "头像图片不能超过 2 MB");
          return;
        }
        const preview = await fileToDataUrl(file);
        setPendingAvatarDataUrl(preview);
        setPendingAvatarPath(null);
        setAvatarPreviewUrl(preview);
        setAvatarRemoved(false);
        return;
      }
      const selected = await openDialog({
        multiple: false,
        filters: [
          {
            name: "人物头像图片",
            extensions: ["png", "jpg", "jpeg", "webp", "gif"],
          },
        ],
      });
      if (!selected || Array.isArray(selected)) return;
      const preview = await ipc.previewAvatarFile(selected);
      setPendingAvatarPath(selected);
      setAvatarPreviewUrl(preview);
      setAvatarRemoved(false);
    } catch (err) {
      showToast("error", formatIpcError(err));
    }
  };

  const handleRemoveAvatar = () => {
    setPendingAvatarPath(null);
    setPendingAvatarDataUrl(null);
    setAvatarPreviewUrl(null);
    setAvatarRemoved(Boolean(person.avatarAssetHash));
  };

  const totalLifePhotos = existingLifeHashes.length + pendingPhotos.length;

  const handlePickLifePhotos = async () => {
    const remaining = 5 - totalLifePhotos;
    if (remaining <= 0) return;
    try {
      if (isBrowserMode) {
        const files = (
          await pickFiles("image/png,image/jpeg,image/webp,image/gif", true)
        ).slice(0, remaining);
        const additions: { path: string; previewUrl: string; dataUrl: string }[] = [];
        for (const file of files) {
          if (file.size > 5 * 1024 * 1024) {
            showToast("error", `图片超过 5 MB：${file.name}`);
            continue;
          }
          let dataUrl: string;
          try {
            dataUrl = await fileToDataUrl(file);
          } catch {
            showToast("error", `不支持的图片格式：${file.name}`);
            continue;
          }
          additions.push({ path: file.name, previewUrl: dataUrl, dataUrl });
        }
        if (additions.length > 0) {
          setPendingPhotos((prev) =>
            [...prev, ...additions].slice(0, Math.max(0, 5 - existingLifeHashes.length))
          );
        }
        return;
      }
      const selected = await openDialog({
        multiple: true,
        filters: [
          {
            name: "生活照图片",
            extensions: ["png", "jpg", "jpeg", "webp", "gif"],
          },
        ],
      });
      if (!selected) return;
      const paths = (Array.isArray(selected) ? selected : [selected]).slice(
        0,
        remaining
      );
      const additions: { path: string; previewUrl: string }[] = [];
      for (const path of paths) {
        const previewUrl = await ipc.previewImageFile(path);
        additions.push({ path, previewUrl });
      }
      if (additions.length > 0) {
        setPendingPhotos((prev) =>
          [...prev, ...additions].slice(
            0,
            Math.max(0, 5 - existingLifeHashes.length)
          )
        );
      }
    } catch (err) {
      showToast("error", formatIpcError(err));
    }
  };

  const handleRemoveExistingPhoto = (index: number) => {
    setExistingLifeHashes((prev) => prev.filter((_, i) => i !== index));
  };

  const handleRemovePendingPhoto = (index: number) => {
    setPendingPhotos((prev) => prev.filter((_, i) => i !== index));
  };

  const displayedAvatarUrl = pendingAvatarPath || pendingAvatarDataUrl
    ? avatarPreviewUrl
    : avatarRemoved
      ? null
      : existingAvatarUrl;
  const hasAvatar =
    (Boolean(person.avatarAssetHash) && !avatarRemoved) ||
    pendingAvatarPath !== null ||
    pendingAvatarDataUrl !== null;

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

  const hasCareerValues = CAREER_FIELDS.some(
    (f) => (person[f.key] ?? "").trim() !== ""
  );
  const hasContactValues = CONTACT_FIELDS.some(
    (f) => (person[f.key] ?? "").trim() !== ""
  );

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const payload: UpdatePersonInput = { id: person.id };

    const trimmedSurname = surname.trim();
    if (trimmedSurname !== person.surname) payload.surname = trimmedSurname;
    const trimmedMiddle = middleName.trim();
    if ((trimmedMiddle || null) !== (person.middleName ?? null)) {
      payload.middleName = trimmedMiddle || null;
    }
    const trimmedGiven = givenName.trim();
    if (trimmedGiven !== person.givenName) payload.givenName = trimmedGiven;
    if (gender !== person.gender) payload.gender = gender;
    if (parsedGenNum !== person.generationNum) payload.generationNum = parsedGenNum;
    if (isLiving !== person.isLiving) payload.isLiving = isLiving;
    if (bioMarkdown !== person.bioMarkdown) payload.bioMarkdown = bioMarkdown;

    const nullableText = (value: string) => value.trim() || null;
    const courtesy = nullableText(courtesyName);
    if (courtesy !== person.courtesyName) payload.courtesyName = courtesy;
    const art = nullableText(artName);
    if (art !== person.artName) payload.artName = art;
    const genChar = nullableText(generationChar);
    if (genChar !== person.generationChar) payload.generationChar = genChar;
    const branch = nullableText(branchName);
    if (branch !== person.branchName) payload.branchName = branch;
    const birthPlaceVal = nullableText(birthPlace);
    if (birthPlaceVal !== person.birthPlace) payload.birthPlace = birthPlaceVal;
    const burialPlaceVal = nullableText(burialPlace);
    if (burialPlaceVal !== person.burialPlace) payload.burialPlace = burialPlaceVal;
    if (!sameFlexDate(birthDate, person.birthDate)) payload.birthDate = birthDate;
    if (!sameFlexDate(deathDate, person.deathDate)) payload.deathDate = deathDate;

    for (const field of EXTRA_FIELDS) {
      const nextVal = nullableText(extra[field.key]);
      if (nextVal !== person[field.key]) {
        (payload as unknown as Record<string, unknown>)[field.key] = nextVal;
      }
    }

    if (pendingAvatarDataUrl) {
      payload.avatarFileDataUrl = pendingAvatarDataUrl;
    } else if (pendingAvatarPath) {
      payload.avatarFilePath = pendingAvatarPath;
    } else if (avatarRemoved && person.avatarAssetHash) {
      payload.avatarAssetHash = null;
    }

    const currentLifeHashes = person.lifePhotoHashes ?? [];
    const hashesChanged =
      existingLifeHashes.length !== currentLifeHashes.length ||
      existingLifeHashes.some((hash, index) => hash !== currentLifeHashes[index]);
    if (hashesChanged) payload.lifePhotoHashes = existingLifeHashes;
    if (pendingPhotos.length > 0) {
      const browserPhotos = pendingPhotos
        .map((photo) => photo.dataUrl)
        .filter((url): url is string => Boolean(url));
      if (browserPhotos.length > 0) {
        payload.addedLifePhotoDataUrls = browserPhotos;
      }
      const pathPhotos = pendingPhotos
        .filter((photo) => !photo.dataUrl)
        .map((photo) => photo.path);
      if (pathPhotos.length > 0) {
        payload.addedLifePhotoPaths = pathPhotos;
      }
    }

    void updatePerson(payload);
  };

  const renderExtraInput = (
    field: (typeof EXTRA_FIELDS)[number],
    multiline = false
  ) => {
    if (multiline) {
      return (
        <textarea
          className="archival-input min-h-20 resize-y text-xs leading-relaxed"
          value={extra[field.key]}
          onChange={(e) => updateExtra(field.key, e.target.value)}
          placeholder={field.placeholder || ""}
        />
      );
    }
    return (
      <input
        type="text"
        className="archival-input py-1.5 text-xs"
        value={extra[field.key]}
        onChange={(e) => updateExtra(field.key, e.target.value)}
        placeholder={field.placeholder || ""}
      />
    );
  };

  const fieldByKey = (key: ExtraFieldKey) =>
    EXTRA_FIELDS.find((f) => f.key === key)!;

  return (
    <form
      key={`${person.id}-${person.updatedAt}`}
      onSubmit={handleSave}
      className="space-y-3"
    >
      <details
        open
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]/60 p-3"
      >
        <summary className="cursor-pointer select-none text-xs font-semibold text-[var(--ink-primary)]">
          头像与基本身份
        </summary>
        <div className="space-y-3 pt-3">
          <div className="flex items-center gap-3">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-serif-archival text-2xl font-bold text-[var(--accent-indigo)]">
              {displayedAvatarUrl ? (
                <img
                  src={displayedAvatarUrl}
                  alt="人物头像"
                  className="h-full w-full object-cover"
                />
              ) : (
                (surname.trim() || person.surname || "?").slice(0, 1)
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePickAvatar()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-vermilion)]"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                选择头像
              </button>
              {hasAvatar && (
                <button
                  type="button"
                  onClick={handleRemoveAvatar}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--ink-secondary)] transition hover:border-[var(--accent-vermilion)] hover:text-[var(--accent-vermilion)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  移除头像
                </button>
              )}
              <span className="w-full text-[10px] text-[var(--ink-muted)]">
                支持 PNG / JPEG / WebP / GIF，最大 2 MB；点击「保存人物档案」后生效
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="archival-label">姓氏</label>
              <input
                className="archival-input font-serif-archival"
                value={surname}
                onChange={(e) => setSurname(e.target.value)}
              />
            </div>
            <div>
              <label className="archival-label">中间名</label>
              <input
                className="archival-input font-serif-archival"
                value={middleName}
                onChange={(e) => setMiddleName(e.target.value)}
                placeholder="如：文"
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

          <div className="grid grid-cols-2 gap-3">
            {(["foreignName1", "foreignName2"] as const).map((key) => {
              const field = fieldByKey(key);
              return (
                <div key={key}>
                  <label className="archival-label">{field.label}</label>
                  {renderExtraInput(field)}
                </div>
              );
            })}
          </div>

          <div>
            <label className="archival-label">{fieldByKey("alias").label}</label>
            {renderExtraInput(fieldByKey("alias"))}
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
        </div>
      </details>

      <details
        open={(person.lifePhotoHashes ?? []).length > 0}
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]/60 p-3"
      >
        <summary className="cursor-pointer select-none text-xs font-semibold text-[var(--ink-primary)]">
          生活照（最多 5 张）
        </summary>
        <div className="space-y-2.5 pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--ink-muted)]">
              {totalLifePhotos} / 5
            </span>
            <button
              type="button"
              onClick={() => void handlePickLifePhotos()}
              disabled={totalLifePhotos >= 5}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] transition hover:border-[var(--accent-vermilion)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              添加照片
            </button>
          </div>

          {totalLifePhotos > 0 ? (
            <div className="grid grid-cols-4 gap-2">
              {existingLifeHashes.map((hash, index) => {
                const url = lifePhotoUrls[hash];
                return (
                  <div
                    key={`existing-${hash}-${index}`}
                    className="group relative aspect-square overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                  >
                    {url ? (
                      <button
                        type="button"
                        onClick={() => setLightboxUrl(url)}
                        className="h-full w-full cursor-zoom-in"
                        aria-label={`查看生活照 ${index + 1}`}
                      >
                        <img
                          src={url}
                          alt={`生活照 ${index + 1}`}
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[10px] text-[var(--ink-muted)]">
                        加载中…
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRemoveExistingPhoto(index)}
                      aria-label="移除生活照"
                      className="absolute right-1 top-1 rounded-md bg-black/55 p-1 text-white transition hover:bg-[var(--accent-vermilion)]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
              {pendingPhotos.map((photo, index) => (
                <div
                  key={`pending-${photo.path}-${index}`}
                  className="group relative aspect-square overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                >
                  <button
                    type="button"
                    onClick={() => setLightboxUrl(photo.previewUrl)}
                    className="h-full w-full cursor-zoom-in"
                    aria-label={`查看生活照 ${existingLifeHashes.length + index + 1}`}
                  >
                    <img
                      src={photo.previewUrl}
                      alt={`生活照 ${existingLifeHashes.length + index + 1}`}
                      className="h-full w-full object-cover"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemovePendingPhoto(index)}
                    aria-label="移除生活照"
                    className="absolute right-1 top-1 rounded-md bg-black/55 p-1 text-white transition hover:bg-[var(--accent-vermilion)]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[10px] text-[var(--ink-muted)]">
              尚未添加生活照，支持 PNG / JPEG / WebP / GIF，单张最大 5 MB。
            </p>
          )}
          <span className="block text-[10px] text-[var(--ink-muted)]">
            点击「保存人物档案」后生效
          </span>
        </div>
      </details>

      <details
        open
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]/60 p-3"
      >
        <summary className="cursor-pointer select-none text-xs font-semibold text-[var(--ink-primary)]">
          生卒与地点
        </summary>
        <div className="space-y-3 pt-3">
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
              <label className="archival-label">{fieldByKey("currentResidence").label}</label>
              {renderExtraInput(fieldByKey("currentResidence"))}
            </div>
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
      </details>

      <details
        open={hasCareerValues}
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]/60 p-3"
      >
        <summary className="cursor-pointer select-none text-xs font-semibold text-[var(--ink-primary)]">
          学经历与职业
        </summary>
        <div className="grid grid-cols-2 gap-3 pt-3">
          {CAREER_FIELDS.map((field) => (
            <div key={field.key}>
              <label className="archival-label">{field.label}</label>
              {renderExtraInput(field)}
            </div>
          ))}
        </div>
      </details>

      <details
        open={hasContactValues}
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]/60 p-3"
      >
        <summary className="cursor-pointer select-none text-xs font-semibold text-[var(--ink-primary)]">
          联络与社群
        </summary>
        <div className="grid grid-cols-2 gap-3 pt-3">
          {CONTACT_FIELDS.map((field) => (
            <div key={field.key}>
              <label className="archival-label">{field.label}</label>
              {renderExtraInput(field)}
            </div>
          ))}
        </div>
      </details>

      <details
        open
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]/60 p-3"
      >
        <summary className="cursor-pointer select-none text-xs font-semibold text-[var(--ink-primary)]">
          个人特征、备注与传记
        </summary>
        <div className="space-y-3 pt-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="archival-label">{fieldByKey("bloodType").label}</label>
              <select
                className="archival-input py-1.5 text-xs"
                value={extra.bloodType}
                onChange={(e) => updateExtra("bloodType", e.target.value)}
              >
                <option value="">未设置</option>
                {BLOOD_TYPE_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
                {extra.bloodType &&
                  !BLOOD_TYPE_OPTIONS.includes(extra.bloodType) && (
                    <option value={extra.bloodType}>{extra.bloodType}</option>
                  )}
              </select>
            </div>
            <div>
              <label className="archival-label">{fieldByKey("religion").label}</label>
              {renderExtraInput(fieldByKey("religion"))}
            </div>
          </div>
          <div>
            <label className="archival-label">{fieldByKey("notes").label}</label>
            {renderExtraInput(fieldByKey("notes"), true)}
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
        </div>
      </details>

      <button
        type="submit"
        className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-vermilion)] py-2 text-xs font-semibold text-[#FAF8F5] shadow-sm transition hover:opacity-90"
      >
        <Save className="h-3.5 w-3.5" />
        保存人物档案
      </button>

      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="生活照预览"
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6"
        >
          <div
            className="relative max-h-full max-w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxUrl}
              alt="生活照大图"
              className="max-h-[85vh] max-w-[85vw] rounded-xl object-contain shadow-2xl"
            />
            <button
              type="button"
              onClick={() => setLightboxUrl(null)}
              aria-label="关闭大图"
              className="absolute -right-2 -top-2 rounded-full bg-[var(--bg-card)] p-1.5 text-[var(--ink-primary)] shadow"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
