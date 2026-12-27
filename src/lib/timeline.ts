import type { FlexDate, Person } from "../types/domain";
import type { GenealogyGraph } from "../types/graph";
import { formatFlexDateDetail, fullName } from "./dateFormat";

export type TimelineCategory = "birth" | "death" | "marriage" | "event";

export interface TimelineEntry {
  id: string;
  category: TimelineCategory;
  year: number | null;
  sortKey: number;
  dateLabel: string;
  title: string;
  description: string;
  place: string | null;
  sourceCitation: string | null;
  personIds: string[];
  branches: string[];
}

function toSortKey(d: FlexDate | null): { year: number | null; sortKey: number } {
  if (!d || d.year === null) return { year: null, sortKey: Number.MAX_SAFE_INTEGER };
  const m = d.month ?? 6;
  const day = d.day ?? 15;
  return { year: d.year, sortKey: d.year * 10000 + m * 100 + day };
}

export function buildTimelineEntries(graph: GenealogyGraph): {
  dated: TimelineEntry[];
  undated: TimelineEntry[];
} {
  const personMap = new Map<string, Person>(
    graph.persons.filter((p) => p.deletedAt === null).map((p) => [p.id, p])
  );
  const dated: TimelineEntry[] = [];
  const undated: TimelineEntry[] = [];

  const pushEntry = (entry: TimelineEntry) => {
    if (entry.year !== null) dated.push(entry);
    else undated.push(entry);
  };

  for (const p of personMap.values()) {
    const name = fullName(p);
    const branches = p.branchName ? [p.branchName] : [];
    if (p.birthDate) {
      const { year, sortKey } = toSortKey(p.birthDate);
      pushEntry({
        id: `birth:${p.id}`,
        category: "birth",
        year,
        sortKey,
        dateLabel: formatFlexDateDetail(p.birthDate),
        title: `${name} 诞生`,
        description: p.generationNum
          ? `第 ${p.generationNum} 世${p.generationChar ? `（${p.generationChar}字辈）` : ""}`
          : "",
        place: p.birthPlace,
        sourceCitation: null,
        personIds: [p.id],
        branches,
      });
    }
    if (p.deathDate) {
      const { year, sortKey } = toSortKey(p.deathDate);
      pushEntry({
        id: `death:${p.id}`,
        category: "death",
        year,
        sortKey,
        dateLabel: formatFlexDateDetail(p.deathDate),
        title: `${name} 逝世`,
        description: p.burialPlace ? `葬于 ${p.burialPlace}` : "",
        place: p.burialPlace,
        sourceCitation: null,
        personIds: [p.id],
        branches,
      });
    }
  }

  for (const f of graph.families) {
    if (f.deletedAt !== null || !f.startDate) continue;
    const p1 = f.partner1Id ? personMap.get(f.partner1Id) : undefined;
    const p2 = f.partner2Id ? personMap.get(f.partner2Id) : undefined;
    const pids = [p1?.id, p2?.id].filter((x): x is string => Boolean(x));
    const names = [p1, p2]
      .filter((x): x is Person => Boolean(x))
      .map((x) => fullName(x))
      .join(" 与 ");
    const branches = Array.from(
      new Set(
        [p1?.branchName, p2?.branchName].filter((x): x is string => Boolean(x))
      )
    );
    const { year, sortKey } = toSortKey(f.startDate);
    pushEntry({
      id: `fam:${f.id}`,
      category: "marriage",
      year,
      sortKey,
      dateLabel: formatFlexDateDetail(f.startDate),
      title: names ? `${names} 缔结婚姻` : "缔结婚姻",
      description: f.notes,
      place: null,
      sourceCitation: null,
      personIds: pids,
      branches,
    });
  }

  for (const ev of graph.events) {
    if (ev.deletedAt !== null) continue;
    const p = ev.personId ? personMap.get(ev.personId) : undefined;
    const { year, sortKey } = toSortKey(ev.eventDate);
    pushEntry({
      id: `ev:${ev.id}`,
      category: "event",
      year,
      sortKey,
      dateLabel: formatFlexDateDetail(ev.eventDate),
      title: ev.title,
      description: ev.description,
      place: ev.place,
      sourceCitation: ev.sourceCitation,
      personIds: p ? [p.id] : [],
      branches: p?.branchName ? [p.branchName] : [],
    });
  }

  dated.sort((a, b) => a.sortKey - b.sortKey);
  return { dated, undated };
}
