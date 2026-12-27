import { useState } from "react";
import { Link2, Plus, Unlink } from "lucide-react";

import type { ChildRelationType, Person, UnionType } from "../../types/domain";
import type { GenealogyGraph } from "../../types/graph";
import { fullName } from "../../lib/dateFormat";
import { useGenealogyStore } from "../../store/useGenealogyStore";

interface FamilyRelationsProps {
  person: Person;
  graph: GenealogyGraph;
}

const UNION_LABELS: Record<UnionType, string> = {
  marriage: "婚姻",
  partnership: "伴侣",
  divorced: "离异",
  widowed: "丧偶",
};

const CHILD_REL_LABELS: Record<ChildRelationType, string> = {
  biological: "亲生",
  adopted: "收养",
  heir_in: "过继入嗣",
  heir_out: "出继",
  step: "继子女",
};

export function FamilyRelations({ person, graph }: FamilyRelationsProps) {
  const selectPerson = useGenealogyStore((s) => s.selectPerson);
  const addQuickRelation = useGenealogyStore((s) => s.addQuickRelation);
  const updateFamily = useGenealogyStore((s) => s.updateFamily);
  const linkChild = useGenealogyStore((s) => s.linkChild);
  const unlinkChild = useGenealogyStore((s) => s.unlinkChild);

  const [linkingFamilyId, setLinkingFamilyId] = useState<string | null>(null);
  const [linkPersonId, setLinkPersonId] = useState("");
  const [linkRelationType, setLinkRelationType] =
    useState<ChildRelationType>("heir_in");

  const personMap = new Map(graph.persons.map((p) => [p.id, p]));
  const familyMap = new Map(graph.families.map((f) => [f.id, f]));

  const originLinks = graph.familyChildren.filter((fc) => fc.childId === person.id);
  const spouseFamilies = graph.families.filter(
    (f) => f.partner1Id === person.id || f.partner2Id === person.id
  );

  const handleLinkExisting = (familyId: string) => {
    if (!linkPersonId) return;
    void linkChild(familyId, linkPersonId, linkRelationType);
    setLinkingFamilyId(null);
    setLinkPersonId("");
  };

  return (
    <div className="space-y-5 text-xs">
      {/* Parents / Origin families */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-[var(--ink-primary)]">原生与嗣亲家庭</h3>
          <button
            type="button"
            onClick={() => void addQuickRelation(person.id, "parents")}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-1 text-[11px] text-[var(--accent-vermilion)] hover:bg-[var(--accent-vermilion-soft)]"
          >
            <Plus className="h-3 w-3" />
            添加父母
          </button>
        </div>

        {originLinks.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--border-strong)] p-3 text-center text-[var(--ink-muted)]">
            暂未关联父母家庭
          </p>
        ) : (
          originLinks.map((fc) => {
            const fam = familyMap.get(fc.familyId);
            if (!fam) return null;
            const p1 = fam.partner1Id ? personMap.get(fam.partner1Id) : null;
            const p2 = fam.partner2Id ? personMap.get(fam.partner2Id) : null;
            return (
              <div
                key={fc.familyId}
                className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  {p1 && (
                    <button
                      type="button"
                      onClick={() => selectPerson(p1.id, true)}
                      className="rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 font-serif-archival text-[var(--ink-primary)] hover:text-[var(--accent-vermilion)]"
                    >
                      {fullName(p1)}
                    </button>
                  )}
                  {p1 && p2 && <span className="text-[var(--ink-muted)]">+</span>}
                  {p2 && (
                    <button
                      type="button"
                      onClick={() => selectPerson(p2.id, true)}
                      className="rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 font-serif-archival text-[var(--ink-primary)] hover:text-[var(--accent-vermilion)]"
                    >
                      {fullName(p2)}
                    </button>
                  )}
                  {!p1 && !p2 && (
                    <span className="text-[var(--ink-muted)]">占位双亲家庭</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <select
                    className="archival-input py-1 text-[11px]"
                    value={fc.relationType}
                    onChange={(e) =>
                      void linkChild(
                        fc.familyId,
                        fc.childId,
                        e.target.value as ChildRelationType,
                        fc.birthOrder
                      )
                    }
                  >
                    {(Object.keys(CHILD_REL_LABELS) as ChildRelationType[]).map((k) => (
                      <option key={k} value={k}>
                        {CHILD_REL_LABELS[k]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void unlinkChild(fc.familyId, fc.childId)}
                    className="rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--ink-muted)] hover:text-[var(--accent-vermilion)]"
                    title="解除此家庭关联"
                  >
                    <Unlink className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* Spouse families & children */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-[var(--ink-primary)]">
            婚姻家庭与子女 ({spouseFamilies.length})
          </h3>
          <button
            type="button"
            onClick={() => void addQuickRelation(person.id, "spouse")}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-1 text-[11px] text-[var(--accent-vermilion)] hover:bg-[var(--accent-vermilion-soft)]"
          >
            <Plus className="h-3 w-3" />
            添加配偶
          </button>
        </div>

        {spouseFamilies.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--border-strong)] p-3 text-center text-[var(--ink-muted)]">
            暂未记录配偶或子女家庭
          </p>
        ) : (
          spouseFamilies.map((fam, idx) => {
            const spouseId =
              fam.partner1Id === person.id ? fam.partner2Id : fam.partner1Id;
            const spouse = spouseId ? personMap.get(spouseId) : null;
            const children = graph.familyChildren
              .filter((fc) => fc.familyId === fam.id)
              .sort((a, b) => a.birthOrder - b.birthOrder);
            const existingChildIds = new Set(children.map((c) => c.childId));
            const linkCandidates = graph.persons.filter(
              (p) =>
                p.id !== person.id &&
                p.id !== spouseId &&
                !existingChildIds.has(p.id)
            );

            return (
              <div
                key={fam.id}
                className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-[var(--ink-muted)]">
                      家庭 {idx + 1}
                    </span>
                    {spouse ? (
                      <button
                        type="button"
                        onClick={() => selectPerson(spouse.id, true)}
                        className="font-serif-archival text-sm font-semibold text-[var(--ink-primary)] hover:text-[var(--accent-vermilion)]"
                      >
                        {fullName(spouse)}
                      </button>
                    ) : (
                      <span className="text-[var(--ink-muted)]">单亲 / 未录配偶</span>
                    )}
                  </div>
                  <select
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--ink-primary)] outline-none"
                    value={fam.unionType}
                    onChange={(e) =>
                      void updateFamily({
                        id: fam.id,
                        unionType: e.target.value as UnionType,
                      })
                    }
                  >
                    {(Object.keys(UNION_LABELS) as UnionType[]).map((u) => (
                      <option key={u} value={u}>
                        {UNION_LABELS[u]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--ink-muted)]">
                      子女 ({children.length})
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setLinkingFamilyId(
                            linkingFamilyId === fam.id ? null : fam.id
                          );
                          setLinkPersonId(linkCandidates[0]?.id ?? "");
                        }}
                        className="inline-flex items-center gap-0.5 text-[11px] text-[var(--ink-secondary)] hover:text-[var(--accent-vermilion)]"
                      >
                        <Link2 className="h-3 w-3" />
                        关联过继
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void addQuickRelation(person.id, "child", {
                            targetFamilyId: fam.id,
                          })
                        }
                        className="inline-flex items-center gap-0.5 text-[11px] text-[var(--accent-indigo)] hover:underline"
                      >
                        <Plus className="h-3 w-3" />
                        新增子女
                      </button>
                    </div>
                  </div>

                  {linkingFamilyId === fam.id && (
                    <div className="space-y-1.5 rounded-lg border border-[var(--accent-indigo)]/30 bg-[var(--bg-elevated)]/60 p-2">
                      <select
                        className="archival-input py-1 text-[11px]"
                        value={linkPersonId}
                        onChange={(e) => setLinkPersonId(e.target.value)}
                      >
                        <option value="">选择已有族人…</option>
                        {linkCandidates.map((cand) => (
                          <option key={cand.id} value={cand.id}>
                            {fullName(cand)}
                            {cand.generationNum ? ` (${cand.generationNum}世)` : ""}
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-1.5">
                        <select
                          className="archival-input py-1 text-[11px]"
                          value={linkRelationType}
                          onChange={(e) =>
                            setLinkRelationType(e.target.value as ChildRelationType)
                          }
                        >
                          {(Object.keys(CHILD_REL_LABELS) as ChildRelationType[]).map(
                            (k) => (
                              <option key={k} value={k}>
                                {CHILD_REL_LABELS[k]}
                              </option>
                            )
                          )}
                        </select>
                        <button
                          type="button"
                          onClick={() => handleLinkExisting(fam.id)}
                          disabled={!linkPersonId}
                          className="shrink-0 rounded-lg bg-[var(--accent-indigo)] px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-40"
                        >
                          关联
                        </button>
                      </div>
                    </div>
                  )}

                  {children.map((fc) => {
                    const child = personMap.get(fc.childId);
                    if (!child) return null;
                    return (
                      <div
                        key={fc.childId}
                        className="flex items-center justify-between rounded-lg bg-[var(--bg-elevated)]/70 px-2.5 py-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => selectPerson(child.id, true)}
                          className="font-serif-archival font-medium text-[var(--ink-primary)] hover:text-[var(--accent-vermilion)]"
                        >
                          {fullName(child)}
                        </button>
                        <span className="rounded bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] text-[var(--accent-indigo)]">
                          {CHILD_REL_LABELS[fc.relationType]}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
