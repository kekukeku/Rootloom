import type { Family, Gender, Person } from "../../types/domain";
import type { GenealogyGraph } from "../../types/graph";

export interface FanSector {
  ahnentafel: number;
  generation: number; // 0 = center focal person, 1..maxGenerations-1
  startAngle: number; // radians, 0 = 12 o'clock (d3.arc convention)
  endAngle: number;
  innerRadius: number;
  outerRadius: number;
  person: Person | null;
  isPlaceholder: boolean;
  childPersonId: string | null;
  expectedGender: Gender;
  lineage: "center" | "paternal" | "maternal";
}

export interface FanLayoutOptions {
  focalPersonId: string | null;
  maxGenerations: number; // clamped 5..8
  spanDegrees: number; // 180 | 240 | 360
  showAllEmptySlots: boolean;
}

export interface FanLayoutResult {
  focalPerson: Person | null;
  sectors: FanSector[];
  maxGenerations: number;
  outerRadius: number;
}

const CENTER_RADIUS = 58;
const RING_BASE_WIDTH = 68;

function findBiologicalParents(
  childId: string,
  persons: Map<string, Person>,
  families: Map<string, Family>,
  parentLinksByChild: Map<string, string[]>
): { father: Person | null; mother: Person | null } {
  const familyIds = parentLinksByChild.get(childId) ?? [];
  let father: Person | null = null;
  let mother: Person | null = null;
  const fallback: Person[] = [];

  for (const fid of familyIds) {
    const fam = families.get(fid);
    if (!fam) continue;
    for (const pid of [fam.partner1Id, fam.partner2Id]) {
      if (!pid) continue;
      const p = persons.get(pid);
      if (!p) continue;
      if (p.gender === "M" && !father) father = p;
      else if (p.gender === "F" && !mother) mother = p;
      else if (p.id !== father?.id && p.id !== mother?.id) fallback.push(p);
    }
    if (father && mother) break;
  }

  for (const p of fallback) {
    if (!father) father = p;
    else if (!mother) mother = p;
  }

  return { father, mother };
}

export function computeFanLayout(
  graph: GenealogyGraph,
  options: FanLayoutOptions
): FanLayoutResult {
  const maxGenerations = Math.max(5, Math.min(8, options.maxGenerations));
  const persons = new Map<string, Person>();
  for (const p of graph.persons) {
    if (p.deletedAt === null) persons.set(p.id, p);
  }

  const families = new Map<string, Family>();
  for (const f of graph.families) {
    if (f.deletedAt === null) families.set(f.id, f);
  }

  // Prefer biological parent links first, then others (e.g. heir_in / adopted)
  const sortedLinks = [...graph.familyChildren]
    .filter((fc) => fc.deletedAt === null)
    .sort((a, b) => {
      const aw = a.relationType === "biological" ? 0 : 1;
      const bw = b.relationType === "biological" ? 0 : 1;
      return aw - bw;
    });

  const parentLinksByChild = new Map<string, string[]>();
  for (const fc of sortedLinks) {
    const arr = parentLinksByChild.get(fc.childId);
    if (arr) arr.push(fc.familyId);
    else parentLinksByChild.set(fc.childId, [fc.familyId]);
  }

  const focalId =
    options.focalPersonId && persons.has(options.focalPersonId)
      ? options.focalPersonId
      : graph.suggestedFocalId && persons.has(graph.suggestedFocalId)
        ? graph.suggestedFocalId
        : graph.persons[0]?.id ?? null;

  if (!focalId) {
    return {
      focalPerson: null,
      sectors: [],
      maxGenerations,
      outerRadius: CENTER_RADIUS,
    };
  }

  const focalPerson = persons.get(focalId)!;
  const ahnenPerson = new Map<number, Person | null>();
  ahnenPerson.set(1, focalPerson);

  const ringCount = maxGenerations - 1;
  const spanRad = (options.spanDegrees * Math.PI) / 180;
  // Center the arc upward around 0 rad (12 o'clock)
  const globalStart = -spanRad / 2;

  const sectors: FanSector[] = [];

  for (let gen = 1; gen <= ringCount; gen++) {
    const slotCount = 1 << gen;
    const angleStep = spanRad / slotCount;
    const ringWidth = gen <= 4 ? RING_BASE_WIDTH : Math.max(46, RING_BASE_WIDTH - (gen - 4) * 6);
    const innerRadius =
      gen === 1
        ? CENTER_RADIUS
        : sectors[sectors.length - 1].outerRadius;
    const outerRadius = innerRadius + ringWidth;

    const firstAhnen = 1 << gen;
    for (let i = 0; i < slotCount; i++) {
      const ahnen = firstAhnen + i;
      const childAhnen = Math.floor(ahnen / 2);
      const isFatherSlot = ahnen % 2 === 0;
      const childPerson = ahnenPerson.get(childAhnen) ?? null;

      let resolvedPerson: Person | null = null;
      if (childPerson) {
        const { father, mother } = findBiologicalParents(
          childPerson.id,
          persons,
          families,
          parentLinksByChild
        );
        resolvedPerson = isFatherSlot ? father : mother;
      }

      ahnenPerson.set(ahnentafelKey(ahnen), resolvedPerson);

      const isDirectMissing = resolvedPerson === null && childPerson !== null;
      const shouldInclude =
        resolvedPerson !== null || isDirectMissing || options.showAllEmptySlots;
      if (!shouldInclude) continue;

      const lineage: FanSector["lineage"] =
        i < slotCount / 2 ? "paternal" : "maternal";

      sectors.push({
        ahnentafel: ahnen,
        generation: gen,
        startAngle: globalStart + i * angleStep,
        endAngle: globalStart + (i + 1) * angleStep,
        innerRadius,
        outerRadius,
        person: resolvedPerson,
        isPlaceholder: resolvedPerson === null,
        childPersonId: childPerson ? childPerson.id : null,
        expectedGender: isFatherSlot ? "M" : "F",
        lineage,
      });
    }
  }

  const maxOuter =
    sectors.length > 0
      ? Math.max(...sectors.map((s) => s.outerRadius))
      : CENTER_RADIUS + ringCount * RING_BASE_WIDTH;

  return {
    focalPerson,
    sectors,
    maxGenerations,
    outerRadius: maxOuter,
  };
}

function ahnentafelKey(n: number): number {
  return n;
}
