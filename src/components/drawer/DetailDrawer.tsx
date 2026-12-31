import { useEffect, useState } from "react";
import { Crosshair, Trash2, Users, X, Calendar, FileText } from "lucide-react";

import { formatLifespan, fullName } from "../../lib/dateFormat";
import { getAvatarDataUrl } from "../../lib/ipc";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { PersonEditor } from "./PersonEditor";
import { FamilyRelations } from "./FamilyRelations";
import { EventList } from "./EventList";

type DrawerTab = "profile" | "relations" | "events";

export function DetailDrawer() {
  const graph = useGenealogyStore((s) => s.graph);
  const selectedPersonId = useGenealogyStore((s) => s.selectedPersonId);
  const focalPersonId = useGenealogyStore((s) => s.focalPersonId);
  const drawerOpen = useGenealogyStore((s) => s.drawerOpen);
  const closeDrawer = useGenealogyStore((s) => s.closeDrawer);
  const setFocalPerson = useGenealogyStore((s) => s.setFocalPerson);
  const deletePerson = useGenealogyStore((s) => s.deletePerson);

  const [tab, setTab] = useState<DrawerTab>("profile");

  const person =
    graph?.persons.find((p) => p.id === selectedPersonId) ?? null;

  const avatarHash = drawerOpen && person ? person.avatarAssetHash : null;
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!avatarHash) {
      setAvatarUrl(null);
      return;
    }
    setAvatarUrl(null);
    getAvatarDataUrl(avatarHash)
      .then((url) => {
        if (!cancelled) setAvatarUrl(url);
      })
      .catch(() => {
        if (!cancelled) setAvatarUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [avatarHash]);

  if (!drawerOpen || !person || !graph) return null;

  const isFocal = focalPersonId === person.id;

  const handleDelete = () => {
    if (
      window.confirm(
        `确定将「${fullName(person)}」移出族谱吗？\n系统将保留软删除墓碑记录，便于后续多端同步。`
      )
    ) {
      void deletePerson(person.id);
    }
  };

  return (
    <aside className="relative z-20 flex h-full w-[388px] shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-panel)] shadow-[-4px_0_20px_rgba(31,35,40,0.04)]">
      {/* Header */}
      <div className="flex items-start justify-between border-b border-[var(--border-subtle)] px-5 py-4">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl font-serif-archival text-xl font-bold ${
              person.isLiving
                ? person.gender === "F"
                  ? "bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)]"
                  : "bg-[var(--accent-indigo-soft)] text-[var(--accent-indigo)]"
                : "bg-[var(--bg-elevated)] text-[var(--ink-secondary)]"
            }`}
          >
            {avatarHash && avatarUrl ? (
              <img
                src={avatarUrl}
                alt={fullName(person)}
                className="h-full w-full object-cover"
              />
            ) : (
              (person.surname || fullName(person)).slice(0, 1)
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate font-serif-archival text-lg font-bold text-[var(--ink-primary)]">
                {fullName(person)}
              </h2>
              {person.generationNum !== null && (
                <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-indigo)]">
                  {person.generationNum}世
                  {person.generationChar ? `·${person.generationChar}` : ""}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
              {formatLifespan(person)}
              {person.branchName ? ` · ${person.branchName}` : ""}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={closeDrawer}
          className="rounded-lg p-1.5 text-[var(--ink-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
          aria-label="关闭详情抽屉"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Quick actions */}
      <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] px-5 py-2.5">
        <button
          type="button"
          onClick={() => setFocalPerson(person.id, true)}
          disabled={isFocal}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs font-medium transition ${
            isFocal
              ? "border-[var(--accent-vermilion)] bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)] cursor-default"
              : "border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--ink-primary)] hover:border-[var(--accent-vermilion)]"
          }`}
        >
          <Crosshair className="h-3.5 w-3.5" />
          {isFocal ? "当前中心焦点" : "设为中心焦点"}
        </button>

        <button
          type="button"
          onClick={handleDelete}
          className="flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] p-1.5 text-[var(--ink-muted)] transition hover:border-[var(--accent-vermilion)] hover:text-[var(--accent-vermilion)]"
          title="移出族谱（软删除）"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-3 border-b border-[var(--border-subtle)] px-3 pt-2">
        {(
          [
            { id: "profile", label: "档案传记", icon: FileText },
            { id: "relations", label: "亲属关系", icon: Users },
            { id: "events", label: "大事记", icon: Calendar },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex items-center justify-center gap-1.5 border-b-2 pb-2.5 text-xs font-medium transition ${
              tab === id
                ? "border-[var(--accent-vermilion)] text-[var(--accent-vermilion)]"
                : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {tab === "profile" && <PersonEditor person={person} meta={graph.meta} />}
        {tab === "relations" && <FamilyRelations person={person} graph={graph} />}
        {tab === "events" && <EventList person={person} graph={graph} />}
      </div>
    </aside>
  );
}
