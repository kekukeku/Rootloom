import type { ChildRelationType, Family, Person } from "../types/domain";
import type { GenealogyGraph } from "../types/graph";

export interface TraditionalNode {
  person: Person;
  generation: number; // absolute generation number (fallback relative)
  spouses: Person[];
  relationFromParent: ChildRelationType | null;
  children: TraditionalNode[];
}

export interface OuyangCell {
  node: TraditionalNode;
  rowStart: number;
  rowSpan: number;
  colIndex: number; // 0..4 within the 5-generation table
  continuedFromPrev: boolean;
  continuesToNext: boolean;
}

export interface OuyangPage {
  pageIndex: number;
  startGeneration: number;
  endGeneration: number;
  generations: number[];
  rowCount: number;
  cells: OuyangCell[];
}

export function findDefaultRootId(
  graph: GenealogyGraph,
  focalPersonId: string | null
): string | null {
  const activePersons = graph.persons.filter((p) => p.deletedAt === null);
  if (activePersons.length === 0) return null;

  const families = new Map(
    graph.families.filter((f) => f.deletedAt === null).map((f) => [f.id, f])
  );
  const persons = new Map(activePersons.map((p) => [p.id, p]));
  const parentFamByChild = new Map<string, Family[]>();

  for (const fc of graph.familyChildren) {
    if (fc.deletedAt !== null) continue;
    const fam = families.get(fc.familyId);
    if (!fam) continue;
    const arr = parentFamByChild.get(fc.childId);
    if (arr) arr.push(fam);
    else parentFamByChild.set(fc.childId, [fam]);
  }

  // Climb upward from focal preferring paternal line
  if (focalPersonId && persons.has(focalPersonId)) {
    let cur = focalPersonId;
    const seen = new Set<string>([cur]);
    while (true) {
      const fams = parentFamByChild.get(cur) ?? [];
      let nextParent: string | null = null;
      for (const fam of fams) {
        const p1 = fam.partner1Id ? persons.get(fam.partner1Id) : null;
        const p2 = fam.partner2Id ? persons.get(fam.partner2Id) : null;
        const candidate =
          p1?.gender === "M"
            ? p1.id
            : p2?.gender === "M"
              ? p2.id
              : p1?.id ?? p2?.id ?? null;
        if (candidate && !seen.has(candidate)) {
          nextParent = candidate;
          break;
        }
      }
      if (!nextParent) return cur;
      seen.add(nextParent);
      cur = nextParent;
    }
  }

  return [...activePersons].sort(
    (a, b) => (a.generationNum ?? 9999) - (b.generationNum ?? 9999)
  )[0].id;
}

export function buildLineageTree(
  graph: GenealogyGraph,
  rootPersonId: string | null
): TraditionalNode | null {
  const persons = new Map(
    graph.persons.filter((p) => p.deletedAt === null).map((p) => [p.id, p])
  );
  const resolvedRoot =
    rootPersonId && persons.has(rootPersonId)
      ? rootPersonId
      : findDefaultRootId(graph, null);
  if (!resolvedRoot) return null;

  const families = graph.families.filter((f) => f.deletedAt === null);
  const partnerFamilies = new Map<string, Family[]>();
  for (const f of families) {
    if (f.partner1Id && persons.has(f.partner1Id)) {
      const arr = partnerFamilies.get(f.partner1Id) ?? [];
      arr.push(f);
      partnerFamilies.set(f.partner1Id, arr);
    }
    if (
      f.partner2Id &&
      persons.has(f.partner2Id) &&
      f.partner2Id !== f.partner1Id
    ) {
      const arr = partnerFamilies.get(f.partner2Id) ?? [];
      arr.push(f);
      partnerFamilies.set(f.partner2Id, arr);
    }
  }

  const childrenByFamily = new Map<
    string,
    Array<{ childId: string; relationType: ChildRelationType; birthOrder: number }>
  >();
  for (const fc of graph.familyChildren) {
    if (fc.deletedAt !== null || !persons.has(fc.childId)) continue;
    const arr = childrenByFamily.get(fc.familyId) ?? [];
    arr.push({
      childId: fc.childId,
      relationType: fc.relationType,
      birthOrder: fc.birthOrder,
    });
    childrenByFamily.set(fc.familyId, arr);
  }
  for (const arr of childrenByFamily.values()) {
    arr.sort((a, b) => a.birthOrder - b.birthOrder);
  }

  const build = (
    pid: string,
    genFallback: number,
    relationFromParent: ChildRelationType | null,
    ancestors: Set<string>
  ): TraditionalNode => {
    const person = persons.get(pid)!;
    const generation = person.generationNum ?? genFallback;
    const fams = partnerFamilies.get(pid) ?? [];

    const spouses: Person[] = [];
    const seenSpouse = new Set<string>();
    const children: TraditionalNode[] = [];
    const seenChild = new Set<string>();

    for (const fam of fams) {
      const spouseId = fam.partner1Id === pid ? fam.partner2Id : fam.partner1Id;
      if (spouseId && !seenSpouse.has(spouseId)) {
        const sp = persons.get(spouseId);
        if (sp) {
          seenSpouse.add(spouseId);
          spouses.push(sp);
        }
      }

      const famKids = childrenByFamily.get(fam.id) ?? [];
      for (const kid of famKids) {
        if (ancestors.has(kid.childId) || seenChild.has(kid.childId)) continue;
        seenChild.add(kid.childId);
        const nextAnc = new Set(ancestors);
        nextAnc.add(kid.childId);
        children.push(
          build(kid.childId, generation + 1, kid.relationType, nextAnc)
        );
      }
    }

    return {
      person,
      generation,
      spouses,
      relationFromParent,
      children,
    };
  };

  return build(
    resolvedRoot,
    persons.get(resolvedRoot)!.generationNum ?? 1,
    null,
    new Set([resolvedRoot])
  );
}

/**
 * Splits a lineage tree into Ouyang (欧式) 5-generation-per-table pages.
 * The 5th generation of page N repeats as the 1st column of page N+1 ("承前表").
 */
export function buildOuyangPages(root: TraditionalNode): OuyangPage[] {
  const pages: OuyangPage[] = [];

  const collectAtGeneration = (
    node: TraditionalNode,
    targetGen: number,
    out: TraditionalNode[]
  ) => {
    if (node.generation === targetGen) {
      out.push(node);
      return;
    }
    if (node.generation < targetGen) {
      for (const ch of node.children) {
        collectAtGeneration(ch, targetGen, out);
      }
    }
  };

  const countMaxGen = (node: TraditionalNode): number => {
    let maxG = node.generation;
    for (const ch of node.children) {
      maxG = Math.max(maxG, countMaxGen(ch));
    }
    return maxG;
  };

  const maxGen = countMaxGen(root);
  const startBase = root.generation;
  const pageCount = Math.max(1, Math.ceil((maxGen - startBase) / 4));

  for (let p = 0; p < pageCount; p++) {
    const startGen = startBase + p * 4;
    const endGen = startGen + 4;
    const generations = [
      startGen,
      startGen + 1,
      startGen + 2,
      startGen + 3,
      startGen + 4,
    ];

    const pageRoots: TraditionalNode[] = [];
    collectAtGeneration(root, startGen, pageRoots);
    if (pageRoots.length === 0) continue;

    const cells: OuyangCell[] = [];

    const countRows = (node: TraditionalNode): number => {
      if (node.generation >= endGen || node.children.length === 0) return 1;
      return node.children.reduce((sum, ch) => sum + countRows(ch), 0);
    };

    const place = (node: TraditionalNode, rowCursor: number): number => {
      const span = countRows(node);
      const colIndex = node.generation - startGen;
      cells.push({
        node,
        rowStart: rowCursor,
        rowSpan: span,
        colIndex,
        continuedFromPrev: p > 0 && colIndex === 0,
        continuesToNext:
          colIndex === 4 && node.children.length > 0 && endGen < maxGen,
      });

      if (node.generation < endGen && node.children.length > 0) {
        let childCursor = rowCursor;
        for (const ch of node.children) {
          childCursor += place(ch, childCursor);
        }
      }
      return span;
    };

    let rowCount = 0;
    for (const pr of pageRoots) {
      rowCount += place(pr, rowCount);
    }

    pages.push({
      pageIndex: p,
      startGeneration: startGen,
      endGeneration: endGen,
      generations,
      rowCount: Math.max(1, rowCount),
      cells,
    });
  }

  return pages;
}
