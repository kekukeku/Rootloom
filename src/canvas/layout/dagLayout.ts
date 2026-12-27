import type {
  ChildRelationType,
  Family,
  FamilyChild,
  Person,
} from "../../types/domain";
import type {
  GenealogyGraph,
  LayoutBounds,
  LayoutEdge,
  LayoutNode,
  LayoutOptions,
  LayoutResult,
  LayoutUnion,
} from "../../types/graph";

export const CARD_WIDTH = 200;
export const CARD_HEIGHT = 86;
export const SPOUSE_GAP = 34;
export const UNIT_GAP = 56;
export const LEVEL_HEIGHT = 176;

interface GraphIndex {
  persons: Map<string, Person>;
  families: Map<string, Family>;
  partnerFamilies: Map<string, Family[]>;
  parentLinks: Map<string, FamilyChild[]>;
  childLinks: Map<string, FamilyChild[]>;
}

function buildIndex(graph: GenealogyGraph): GraphIndex {
  const persons = new Map<string, Person>();
  for (const p of graph.persons) {
    if (p.deletedAt === null) {
      persons.set(p.id, p);
    }
  }

  const families = new Map<string, Family>();
  const partnerFamilies = new Map<string, Family[]>();
  const pushPartnerFam = (pid: string, fam: Family) => {
    const arr = partnerFamilies.get(pid);
    if (arr) {
      arr.push(fam);
    } else {
      partnerFamilies.set(pid, [fam]);
    }
  };

  for (const f of graph.families) {
    if (f.deletedAt !== null) continue;
    families.set(f.id, f);
    if (f.partner1Id && persons.has(f.partner1Id)) {
      pushPartnerFam(f.partner1Id, f);
    }
    if (f.partner2Id && persons.has(f.partner2Id) && f.partner2Id !== f.partner1Id) {
      pushPartnerFam(f.partner2Id, f);
    }
  }

  const parentLinks = new Map<string, FamilyChild[]>();
  const childLinks = new Map<string, FamilyChild[]>();

  for (const fc of graph.familyChildren) {
    if (fc.deletedAt !== null) continue;
    if (!families.has(fc.familyId) || !persons.has(fc.childId)) continue;

    const pArr = parentLinks.get(fc.childId);
    if (pArr) pArr.push(fc);
    else parentLinks.set(fc.childId, [fc]);

    const cArr = childLinks.get(fc.familyId);
    if (cArr) cArr.push(fc);
    else childLinks.set(fc.familyId, [fc]);
  }

  for (const list of childLinks.values()) {
    list.sort((a, b) => a.birthOrder - b.birthOrder || a.childId.localeCompare(b.childId));
  }

  return { persons, families, partnerFamilies, parentLinks, childLinks };
}

function getPartnerIds(fam: Family, index: GraphIndex): string[] {
  const ids: string[] = [];
  if (fam.partner1Id && index.persons.has(fam.partner1Id)) ids.push(fam.partner1Id);
  if (
    fam.partner2Id &&
    index.persons.has(fam.partner2Id) &&
    fam.partner2Id !== fam.partner1Id
  ) {
    ids.push(fam.partner2Id);
  }
  return ids;
}

function countHiddenDescendants(
  rootId: string,
  index: GraphIndex,
  alreadyVisible: ReadonlySet<string>
): number {
  const seen = new Set<string>([rootId]);
  const queue: string[] = [rootId];
  let count = 0;

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const fams = index.partnerFamilies.get(cur) ?? [];
    for (const fam of fams) {
      const children = index.childLinks.get(fam.id) ?? [];
      for (const link of children) {
        if (!seen.has(link.childId)) {
          seen.add(link.childId);
          if (!alreadyVisible.has(link.childId)) {
            count += 1;
          }
          queue.push(link.childId);
        }
      }
    }
  }
  return count;
}

function hasAnyChildren(personId: string, index: GraphIndex): boolean {
  const fams = index.partnerFamilies.get(personId) ?? [];
  for (const fam of fams) {
    const children = index.childLinks.get(fam.id);
    if (children && children.length > 0) return true;
  }
  return false;
}

function relationLabel(rel: ChildRelationType): string | undefined {
  switch (rel) {
    case "heir_in":
      return "嗣";
    case "heir_out":
      return "出";
    case "adopted":
      return "养";
    case "step":
      return "继";
    default:
      return undefined;
  }
}

function assignSubgraphLevels(
  focalId: string,
  index: GraphIndex,
  options: LayoutOptions
): Map<string, number> {
  const levels = new Map<string, number>();
  levels.set(focalId, 0);

  const includeSpousesAtLevel = (personId: string, lvl: number) => {
    const fams = index.partnerFamilies.get(personId) ?? [];
    for (const fam of fams) {
      for (const pid of getPartnerIds(fam, index)) {
        if (!levels.has(pid)) {
          levels.set(pid, lvl);
        }
      }
    }
  };

  includeSpousesAtLevel(focalId, 0);

  // Ancestor BFS (only in hourglass mode)
  if (options.treeMode === "hourglass" && options.ancestorDepth > 0) {
    const ancQueue: Array<{ id: string; depth: number }> = [
      { id: focalId, depth: 0 },
    ];
    const ancVisited = new Set<string>([focalId]);

    while (ancQueue.length > 0) {
      const { id, depth } = ancQueue.shift()!;
      if (depth >= options.ancestorDepth) continue;
      const pLinks = index.parentLinks.get(id) ?? [];
      for (const link of pLinks) {
        const fam = index.families.get(link.familyId);
        if (!fam) continue;
        const partners = getPartnerIds(fam, index);
        for (const pid of partners) {
          if (!levels.has(pid)) {
            levels.set(pid, -(depth + 1));
          }
          if (!ancVisited.has(pid)) {
            ancVisited.add(pid);
            ancQueue.push({ id: pid, depth: depth + 1 });
          }
          includeSpousesAtLevel(pid, -(depth + 1));
        }
        // Include direct siblings of focal person (level 0)
        if (depth === 0) {
          const sibLinks = index.childLinks.get(fam.id) ?? [];
          for (const sib of sibLinks) {
            if (!levels.has(sib.childId)) {
              levels.set(sib.childId, 0);
            }
            includeSpousesAtLevel(sib.childId, 0);
          }
        }
      }
    }

    // Also include uncles/aunts/cousins descending from depth-1 ancestors up to descendantDepth?
    // Keep hourglass clean: expand descendants from focal + focal's siblings + any visible ancestors
    // up to level `descendantDepth` while respecting collapse and stopping at `depth` from focal.
  }

  // Descendant BFS
  const descQueue: Array<{ id: string; lvl: number }> = [];
  // Seed descendants from all nodes currently at level <= 0 whose children should appear
  for (const [id, lvl] of Array.from(levels.entries())) {
    if (lvl <= 0 && !options.collapsedNodeIds.has(id)) {
      // In hourglass mode, include branches descending from ancestors down to level 0
      // and from focal & focal's siblings down to descendantDepth.
      descQueue.push({ id, lvl });
    }
  }
  const descExpanded = new Set<string>(descQueue.map((q) => q.id));

  while (descQueue.length > 0) {
    const { id, lvl } = descQueue.shift()!;
    if (options.collapsedNodeIds.has(id)) continue;
    if (lvl >= options.descendantDepth) continue;

    // Limit ancestor sibling subtrees to stay at or above level 1 unless focal branch
    const maxChildLevel =
      id === focalId || lvl >= 0 ? options.descendantDepth : options.descendantDepth;

    const fams = index.partnerFamilies.get(id) ?? [];
    for (const fam of fams) {
      const children = index.childLinks.get(fam.id) ?? [];
      for (const link of children) {
        const nextLvl = lvl + 1;
        if (nextLvl > maxChildLevel) continue;
        if (!levels.has(link.childId)) {
          levels.set(link.childId, nextLvl);
          includeSpousesAtLevel(link.childId, nextLvl);
        }
        const childLevel = levels.get(link.childId)!;
        if (
          childLevel > lvl &&
          childLevel < options.descendantDepth &&
          !options.collapsedNodeIds.has(link.childId) &&
          !descExpanded.has(link.childId)
        ) {
          descExpanded.add(link.childId);
          descQueue.push({ id: link.childId, lvl: childLevel });
        }
      }
    }
  }

  return levels;
}

interface RowCluster {
  id: string;
  memberIds: string[];
  level: number;
  width: number;
  x: number; // left edge x
}

function buildRowClusters(
  memberIds: string[],
  level: number,
  index: GraphIndex,
  visibleSet: ReadonlySet<string>
): RowCluster[] {
  const inRow = new Set(memberIds);
  const visited = new Set<string>();
  const clusters: RowCluster[] = [];

  // Prefer ordering starting from nodes with highest degree (multi-spouse anchors centered)
  const degree = (id: string) => {
    const fams = index.partnerFamilies.get(id) ?? [];
    let d = 0;
    for (const fam of fams) {
      for (const pid of getPartnerIds(fam, index)) {
        if (pid !== id && inRow.has(pid) && visibleSet.has(pid)) d += 1;
      }
    }
    return d;
  };

  const sortedSeeds = [...memberIds].sort(
    (a, b) => degree(b) - degree(a) || a.localeCompare(b)
  );

  for (const seed of sortedSeeds) {
    if (visited.has(seed)) continue;
    // Collect connected component of spouses within this row
    const comp: string[] = [];
    const stack = [seed];
    visited.add(seed);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      comp.push(cur);
      const fams = index.partnerFamilies.get(cur) ?? [];
      for (const fam of fams) {
        for (const pid of getPartnerIds(fam, index)) {
          if (!visited.has(pid) && inRow.has(pid)) {
            visited.add(pid);
            stack.push(pid);
          }
        }
      }
    }

    // Arrange multi-spouse chain so the anchor with >=2 spouses sits in the middle when len === 3
    let ordered: string[];
    if (comp.length === 2) {
      ordered = comp.sort((a, b) => {
        const ga = index.persons.get(a)?.gender ?? "U";
        const gb = index.persons.get(b)?.gender ?? "U";
        if (ga === "M" && gb !== "M") return -1;
        if (gb === "M" && ga !== "M") return 1;
        return a.localeCompare(b);
      });
    } else if (comp.length === 3) {
      const hub = comp.find((id) => degree(id) >= 2) ?? comp[0];
      const others = comp.filter((id) => id !== hub).sort();
      ordered = [others[0], hub, others[1]];
    } else {
      ordered = comp.sort((a, b) => degree(b) - degree(a) || a.localeCompare(b));
    }

    const width =
      ordered.length * CARD_WIDTH + Math.max(0, ordered.length - 1) * SPOUSE_GAP;

    clusters.push({
      id: `cluster:${level}:${ordered[0]}`,
      memberIds: ordered,
      level,
      width,
      x: 0,
    });
  }

  return clusters;
}

function sweepNonOverlap(clusters: RowCluster[]): void {
  if (clusters.length === 0) return;
  for (let i = 1; i < clusters.length; i++) {
    const prev = clusters[i - 1];
    const cur = clusters[i];
    const minLeft = prev.x + prev.width + UNIT_GAP;
    if (cur.x < minLeft) {
      cur.x = minLeft;
    }
  }
}

function layoutRowByDesired(
  clusters: RowCluster[],
  desiredCenter: (c: RowCluster) => number | null
): void {
  if (clusters.length === 0) return;

  const keyed = clusters.map((c, idx) => ({
    cluster: c,
    desired: desiredCenter(c),
    idx,
  }));

  // Assign fallback desired centers preserving relative order
  const known = keyed.filter((k) => k.desired !== null);
  if (known.length > 0) {
    keyed.sort((a, b) => {
      if (a.desired !== null && b.desired !== null) {
        return a.desired - b.desired || a.idx - b.idx;
      }
      return a.idx - b.idx;
    });
  }

  let cursor = 0;
  for (let i = 0; i < keyed.length; i++) {
    const k = keyed[i];
    const targetLeft =
      k.desired !== null ? k.desired - k.cluster.width / 2 : cursor;
    k.cluster.x = i === 0 ? targetLeft : Math.max(targetLeft, cursor);
    cursor = k.cluster.x + k.cluster.width + UNIT_GAP;
  }

  const ordered = keyed.map((k) => k.cluster);
  sweepNonOverlap(ordered);

  // Pull whole row slightly toward average desired center so it stays balanced
  const diffs: number[] = [];
  for (const k of keyed) {
    if (k.desired !== null) {
      diffs.push(k.desired - (k.cluster.x + k.cluster.width / 2));
    }
  }
  if (diffs.length > 0) {
    const avgShift = diffs.reduce((s, d) => s + d, 0) / diffs.length;
    for (const c of ordered) {
      c.x += avgShift;
    }
  }

  // Write back in sorted left-to-right order
  clusters.splice(0, clusters.length, ...ordered);
}

export function computeDagLayout(
  graph: GenealogyGraph,
  options: LayoutOptions
): LayoutResult {
  const index = buildIndex(graph);
  const focalId =
    options.focalPersonId && index.persons.has(options.focalPersonId)
      ? options.focalPersonId
      : graph.suggestedFocalId && index.persons.has(graph.suggestedFocalId)
        ? graph.suggestedFocalId
        : graph.persons[0]?.id ?? null;

  if (!focalId) {
    return {
      nodes: [],
      unions: [],
      edges: [],
      bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, height: 0 },
      focalNodeId: null,
    };
  }

  const levelsMap = assignSubgraphLevels(focalId, index, options);
  const visibleSet = new Set<string>(levelsMap.keys());

  // Group visible nodes by level
  const byLevel = new Map<number, string[]>();
  for (const [id, lvl] of levelsMap.entries()) {
    const arr = byLevel.get(lvl);
    if (arr) arr.push(id);
    else byLevel.set(lvl, [id]);
  }
  const sortedLevels = Array.from(byLevel.keys()).sort((a, b) => a - b);

  // Build spouse clusters per level
  const rowClusters = new Map<number, RowCluster[]>();
  const nodeX = new Map<string, number>();
  const nodeY = new Map<string, number>();

  for (const lvl of sortedLevels) {
    const clusters = buildRowClusters(byLevel.get(lvl) ?? [], lvl, index, visibleSet);
    rowClusters.set(lvl, clusters);
  }

  const commitRowPositions = (lvl: number) => {
    const clusters = rowClusters.get(lvl) ?? [];
    for (const c of clusters) {
      let cx = c.x;
      for (const mid of c.memberIds) {
        nodeX.set(mid, cx + CARD_WIDTH / 2);
        nodeY.set(mid, lvl * LEVEL_HEIGHT);
        cx += CARD_WIDTH + SPOUSE_GAP;
      }
    }
  };

  // Initial placement left-to-right centered at 0
  for (const lvl of sortedLevels) {
    const clusters = rowClusters.get(lvl) ?? [];
    const totalW =
      clusters.reduce((sum, c) => sum + c.width, 0) +
      Math.max(0, clusters.length - 1) * UNIT_GAP;
    let cursor = -totalW / 2;
    for (const c of clusters) {
      c.x = cursor;
      cursor += c.width + UNIT_GAP;
    }
    commitRowPositions(lvl);
  }

  const avgX = (ids: string[]): number | null => {
    const xs: number[] = [];
    for (const id of ids) {
      const x = nodeX.get(id);
      if (x !== undefined) xs.push(x);
    }
    if (xs.length === 0) return null;
    return xs.reduce((s, v) => s + v, 0) / xs.length;
  };

  const parentAnchorCenter = (c: RowCluster): number | null => {
    const xs: number[] = [];
    for (const mid of c.memberIds) {
      const pLinks = index.parentLinks.get(mid) ?? [];
      for (const link of pLinks) {
        const fam = index.families.get(link.familyId);
        if (!fam) continue;
        const pCenter = avgX(getPartnerIds(fam, index));
        if (pCenter !== null) xs.push(pCenter);
      }
    }
    if (xs.length === 0) return null;
    return xs.reduce((s, v) => s + v, 0) / xs.length;
  };

  const childAnchorCenter = (c: RowCluster): number | null => {
    const xs: number[] = [];
    for (const mid of c.memberIds) {
      const fams = index.partnerFamilies.get(mid) ?? [];
      for (const fam of fams) {
        const children = index.childLinks.get(fam.id) ?? [];
        for (const link of children) {
          const cx = nodeX.get(link.childId);
          if (cx !== undefined) xs.push(cx);
        }
      }
    }
    if (xs.length === 0) return null;
    return xs.reduce((s, v) => s + v, 0) / xs.length;
  };

  // 2-pass barycenter refinement (top-down, then bottom-up, then top-down)
  for (let pass = 0; pass < 2; pass++) {
    for (const lvl of sortedLevels) {
      const clusters = rowClusters.get(lvl) ?? [];
      layoutRowByDesired(clusters, parentAnchorCenter);
      commitRowPositions(lvl);
    }
    for (let i = sortedLevels.length - 1; i >= 0; i--) {
      const lvl = sortedLevels[i];
      const clusters = rowClusters.get(lvl) ?? [];
      layoutRowByDesired(clusters, childAnchorCenter);
      commitRowPositions(lvl);
    }
  }

  // Final non-overlap assertion sweep on each row
  for (const lvl of sortedLevels) {
    const clusters = rowClusters.get(lvl) ?? [];
    clusters.sort((a, b) => a.x - b.x);
    sweepNonOverlap(clusters);
    commitRowPositions(lvl);
  }

  // Shift layout so focal node sits at (0, 0)
  const fx = nodeX.get(focalId) ?? 0;
  const fy = nodeY.get(focalId) ?? 0;
  for (const id of visibleSet) {
    nodeX.set(id, (nodeX.get(id) ?? 0) - fx);
    nodeY.set(id, (nodeY.get(id) ?? 0) - fy);
  }

  // Build LayoutNodes
  const nodes: LayoutNode[] = [];
  for (const id of visibleSet) {
    const person = index.persons.get(id)!;
    const isCollapsed = options.collapsedNodeIds.has(id);
    const collapsible = hasAnyChildren(id, index);
    const hiddenDescendantCount = isCollapsed
      ? countHiddenDescendants(id, index, visibleSet)
      : 0;
    nodes.push({
      person,
      x: nodeX.get(id) ?? 0,
      y: nodeY.get(id) ?? 0,
      level: levelsMap.get(id) ?? 0,
      isFocal: id === focalId,
      isCollapsed,
      hasCollapsibleChildren: collapsible,
      hiddenDescendantCount,
    });
  }

  // Build LayoutUnions & LayoutEdges
  const unions: LayoutUnion[] = [];
  const edges: LayoutEdge[] = [];

  for (const fam of index.families.values()) {
    const partners = getPartnerIds(fam, index).filter((pid) => visibleSet.has(pid));
    const childLinks = (index.childLinks.get(fam.id) ?? []).filter((fc) =>
      visibleSet.has(fc.childId)
    );

    if (partners.length === 0 && childLinks.length === 0) continue;

    let ux = 0;
    let uy = 0;
    let uLevel = 0;

    if (partners.length === 2) {
      const [p1, p2] = partners;
      const x1 = nodeX.get(p1)!;
      const x2 = nodeX.get(p2)!;
      const y1 = nodeY.get(p1)!;
      const y2 = nodeY.get(p2)!;
      uLevel = levelsMap.get(p1)!;

      // Spouse edge: direct line if adjacent, subtle bridge arc if spanning another spouse
      const dist = Math.abs(x2 - x1);
      const isDirect = dist <= CARD_WIDTH + SPOUSE_GAP + 8;
      const leftX = Math.min(x1, x2) + CARD_WIDTH / 2;
      const rightX = Math.max(x1, x2) - CARD_WIDTH / 2;

      if (isDirect && Math.abs(y1 - y2) < 1) {
        ux = (x1 + x2) / 2;
        uy = y1;
        edges.push({
          id: `spouse:${fam.id}`,
          kind: "spouse",
          familyId: fam.id,
          sourceId: p1,
          targetId: p2,
          path: `M ${leftX} ${y1} L ${rightX} ${y2}`,
          unionType: fam.unionType,
          label:
            fam.unionType === "divorced"
              ? "离"
              : fam.unionType === "widowed"
                ? "故"
                : undefined,
          labelX: ux,
          labelY: uy - 12,
        });
      } else {
        const bridgeY = Math.min(y1, y2) - CARD_HEIGHT / 2 - 14;
        ux = (x1 + x2) / 2;
        uy = bridgeY;
        edges.push({
          id: `spouse:${fam.id}`,
          kind: "spouse",
          familyId: fam.id,
          sourceId: p1,
          targetId: p2,
          path: `M ${x1} ${y1 - CARD_HEIGHT / 2} L ${x1} ${bridgeY + 8} Q ${x1} ${bridgeY} ${x1 + (x2 > x1 ? 8 : -8)} ${bridgeY} L ${x2 - (x2 > x1 ? 8 : -8)} ${bridgeY} Q ${x2} ${bridgeY} ${x2} ${bridgeY + 8} L ${x2} ${y2 - CARD_HEIGHT / 2}`,
          unionType: fam.unionType,
          label:
            fam.unionType === "divorced"
              ? "离"
              : fam.unionType === "widowed"
                ? "故"
                : undefined,
          labelX: ux,
          labelY: bridgeY - 8,
        });
      }
    } else if (partners.length === 1) {
      const p1 = partners[0];
      ux = nodeX.get(p1)!;
      uy = nodeY.get(p1)! + CARD_HEIGHT / 2;
      uLevel = levelsMap.get(p1)!;
    } else {
      // Parentless sibling family: anchor above children
      const cxs = childLinks.map((fc) => nodeX.get(fc.childId)!);
      const cys = childLinks.map((fc) => nodeY.get(fc.childId)!);
      ux = cxs.reduce((s, v) => s + v, 0) / cxs.length;
      uy = Math.min(...cys) - CARD_HEIGHT / 2 - 36;
      uLevel = (levelsMap.get(childLinks[0].childId) ?? 0) - 1;
    }

    unions.push({
      familyId: fam.id,
      family: fam,
      x: ux,
      y: uy,
      level: uLevel,
      partnerIds: partners,
      childIds: childLinks.map((fc) => fc.childId),
    });

    // Parent-child smooth orthogonal paths
    for (const fc of childLinks) {
      const cx = nodeX.get(fc.childId)!;
      const cy = nodeY.get(fc.childId)! - CARD_HEIGHT / 2;
      const startY =
        partners.length === 2
          ? uy
          : uy;
      const midY = startY + Math.max(24, (cy - startY) * 0.56);

      const path =
        Math.abs(cx - ux) < 2
          ? `M ${ux} ${startY} L ${cx} ${cy}`
          : `M ${ux} ${startY} L ${ux} ${midY - 8} Q ${ux} ${midY} ${ux + (cx > ux ? 8 : -8)} ${midY} L ${cx - (cx > ux ? 8 : -8)} ${midY} Q ${cx} ${midY} ${cx} ${midY + 8} L ${cx} ${cy}`;

      const lbl = relationLabel(fc.relationType);
      edges.push({
        id: `pc:${fam.id}:${fc.childId}`,
        kind: "parent_child",
        familyId: fam.id,
        sourceId: fam.id,
        targetId: fc.childId,
        path,
        relationType: fc.relationType,
        label: lbl,
        labelX: cx,
        labelY: cy - 12,
      });
    }
  }

  // Compute tight bounding box
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x - CARD_WIDTH / 2);
    maxX = Math.max(maxX, n.x + CARD_WIDTH / 2);
    minY = Math.min(minY, n.y - CARD_HEIGHT / 2);
    maxY = Math.max(maxY, n.y + CARD_HEIGHT / 2);
  }
  const pad = 48;
  const bounds: LayoutBounds = {
    minX: minX - pad,
    maxX: maxX + pad,
    minY: minY - pad,
    maxY: maxY + pad,
    width: maxX - minX + pad * 2,
    height: maxY - minY + pad * 2,
  };

  return {
    nodes,
    unions,
    edges,
    bounds,
    focalNodeId: focalId,
  };
}
