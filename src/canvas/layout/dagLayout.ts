import type {
  ChildRelationType,
  Family,
  FamilyChild,
  Person,
  QuickRelationKind,
} from "../../types/domain";
import type {
  GenealogyGraph,
  LayoutBounds,
  LayoutEdge,
  LayoutNode,
  LayoutOptions,
  LayoutResult,
  LayoutUnion,
  NodePoint,
  TreeMode,
} from "../../types/graph";

export const CARD_WIDTH = 200;
export const CARD_HEIGHT = 86;
export const SPOUSE_GAP = 34;
export const UNIT_GAP = 56;
export const LEVEL_HEIGHT = 176;

export const LANE_PAD_X = 12;
export const MIN_LANE_SPACING = 13;
export const CORRIDOR_MARGIN_Y = 17;
export const MAX_LANES_FOR_HEIGHT = 8;
const DEFAULT_CARD_CORRIDOR = LEVEL_HEIGHT - CARD_HEIGHT; // 90px
const MULTI_PARENT_ENTRY_STEP = 24; // 2 families -> -12 / +12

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

function spouseEdgeLabel(fam: Family): string | undefined {
  if (fam.unionType === "divorced") return "离";
  if (fam.unionType === "widowed") return "故";
  return undefined;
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
  }

  // Descendant BFS
  const descQueue: Array<{ id: string; lvl: number }> = [];
  for (const [id, lvl] of Array.from(levels.entries())) {
    if (lvl <= 0 && !options.collapsedNodeIds.has(id)) {
      descQueue.push({ id, lvl });
    }
  }
  const descExpanded = new Set<string>(descQueue.map((q) => q.id));

  while (descQueue.length > 0) {
    const { id, lvl } = descQueue.shift()!;
    if (options.collapsedNodeIds.has(id)) continue;
    if (lvl >= options.descendantDepth) continue;

    const maxChildLevel = options.descendantDepth;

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

/**
 * Monotonic-order local 1D block placement via Pool Adjacent Violators.
 * Minimizes sum of squared deviations from desired centers while keeping
 * every adjacent gap >= UNIT_GAP. No global drift; strict comparator.
 */
function layoutRowByDesired(
  clusters: RowCluster[],
  desiredCenter: (c: RowCluster) => number | null
): void {
  if (clusters.length === 0) return;

  const keyed = clusters.map((c, idx) => {
    const d = desiredCenter(c);
    const eff = d !== null && Number.isFinite(d) ? d : c.x + c.width / 2;
    return { cluster: c, eff, idx };
  });

  keyed.sort((a, b) => a.eff - b.eff || a.idx - b.idx);

  const ordered = keyed.map((k) => k.cluster);
  const offsets: number[] = [];
  const targets: number[] = [];
  let cumulative = 0;
  for (let i = 0; i < ordered.length; i++) {
    const c = ordered[i];
    offsets.push(cumulative);
    const desiredLeft = keyed[i].eff - c.width / 2;
    targets.push(desiredLeft - cumulative);
    cumulative += c.width + UNIT_GAP;
  }

  // PAVA for nondecreasing y_i minimizing sum (y_i - targets_i)^2.
  const sums: number[] = [];
  const counts: number[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  const stack: number[] = []; // indices into sums/counts/starts/ends
  for (let i = 0; i < targets.length; i++) {
    let sum = targets[i];
    let count = 1;
    let start = i;
    let end = i;
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (sums[top] / counts[top] <= sum / count) break;
      stack.pop();
      sum += sums[top];
      count += counts[top];
      start = starts[top];
      end = i;
    }
    const blockIdx = sums.length;
    sums.push(sum);
    counts.push(count);
    starts.push(start);
    ends.push(end);
    stack.push(blockIdx);
  }

  for (const blockIdx of stack) {
    const mean = sums[blockIdx] / counts[blockIdx];
    for (let i = starts[blockIdx]; i <= ends[blockIdx]; i++) {
      ordered[i].x = mean + offsets[i];
    }
  }

  clusters.splice(0, clusters.length, ...ordered);
}

interface FamilyRuntime {
  family: Family;
  familyId: string;
  partners: string[];
  childLinks: FamilyChild[];
  uLevel: number;
  isBridge: boolean;
  standardMidY: number | null;
}

interface LaneInterval {
  familyId: string;
  spanMin: number;
  spanMax: number;
}

interface LayoutContext {
  index: GraphIndex;
  focalId: string;
  levelsMap: Map<string, number>;
  visibleSet: Set<string>;
  autoPositions: Map<string, NodePoint>;
  families: FamilyRuntime[];
  familyById: Map<string, FamilyRuntime>;
  personFamilyIds: Map<string, Set<string>>;
  entryOffsetByChild: Map<string, Map<string, number>>;
}

function corridorHeight(laneCount: number): number {
  if (laneCount <= 0) return DEFAULT_CARD_CORRIDOR;
  const capped = Math.min(laneCount, MAX_LANES_FOR_HEIGHT);
  const needed =
    CORRIDOR_MARGIN_Y * 2 + (Math.max(1, capped) - 1) * MIN_LANE_SPACING;
  return Math.max(DEFAULT_CARD_CORRIDOR, needed);
}

function buildAutoLayoutContext(
  graph: GenealogyGraph,
  options: LayoutOptions
): LayoutContext | null {
  const index = buildIndex(graph);
  const focalId =
    options.focalPersonId && index.persons.has(options.focalPersonId)
      ? options.focalPersonId
      : graph.suggestedFocalId && index.persons.has(graph.suggestedFocalId)
        ? graph.suggestedFocalId
        : graph.persons[0]?.id ?? null;

  if (!focalId) return null;

  const levelsMap = assignSubgraphLevels(focalId, index, options);
  const visibleSet = new Set<string>(levelsMap.keys());

  const byLevel = new Map<number, string[]>();
  for (const [id, lvl] of levelsMap.entries()) {
    const arr = byLevel.get(lvl);
    if (arr) arr.push(id);
    else byLevel.set(lvl, [id]);
  }
  const sortedLevels = Array.from(byLevel.keys()).sort((a, b) => a - b);

  const rowClusters = new Map<number, RowCluster[]>();
  const nodeX = new Map<string, number>();
  for (const lvl of sortedLevels) {
    rowClusters.set(
      lvl,
      buildRowClusters(byLevel.get(lvl) ?? [], lvl, index, visibleSet)
    );
  }

  const commitX = (lvl: number) => {
    const clusters = rowClusters.get(lvl) ?? [];
    for (const c of clusters) {
      let cx = c.x;
      for (const mid of c.memberIds) {
        nodeX.set(mid, cx + CARD_WIDTH / 2);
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
    commitX(lvl);
  }

  const avgX = (ids: string[]): number | null => {
    const xs: number[] = [];
    for (const id of ids) {
      const x = nodeX.get(id);
      if (x !== undefined) xs.push(x);
    }
    if (xs.length === 0) return null;
    let sum = 0;
    for (const v of xs) sum += v;
    return sum / xs.length;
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
    let sum = 0;
    for (const v of xs) sum += v;
    return sum / xs.length;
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
    let sum = 0;
    for (const v of xs) sum += v;
    return sum / xs.length;
  };

  // Barycenter refinement: 2x (top-down + bottom-up), then final top-down pass.
  for (let pass = 0; pass < 2; pass++) {
    for (const lvl of sortedLevels) {
      layoutRowByDesired(rowClusters.get(lvl) ?? [], parentAnchorCenter);
      commitX(lvl);
    }
    for (let i = sortedLevels.length - 1; i >= 0; i--) {
      const lvl = sortedLevels[i];
      layoutRowByDesired(rowClusters.get(lvl) ?? [], childAnchorCenter);
      commitX(lvl);
    }
  }
  for (const lvl of sortedLevels) {
    layoutRowByDesired(rowClusters.get(lvl) ?? [], parentAnchorCenter);
    commitX(lvl);
  }

  // Final non-overlap assertion sweep on each row
  for (const lvl of sortedLevels) {
    const clusters = rowClusters.get(lvl) ?? [];
    clusters.sort((a, b) => a.x - b.x);
    sweepNonOverlap(clusters);
    commitX(lvl);
  }

  // Shift auto x so focal node sits at x = 0
  const fx = nodeX.get(focalId) ?? 0;
  const autoX = new Map<string, number>();
  for (const id of visibleSet) {
    autoX.set(id, (nodeX.get(id) ?? 0) - fx);
  }

  // Build active family runtimes (sorted by familyId for deterministic output)
  const sortedFamilies = Array.from(index.families.values()).sort((a, b) =>
    a.id.localeCompare(b.id)
  );
  const families: FamilyRuntime[] = [];
  const familyById = new Map<string, FamilyRuntime>();

  for (const fam of sortedFamilies) {
    const partners = getPartnerIds(fam, index).filter((pid) => visibleSet.has(pid));
    const childLinks = (index.childLinks.get(fam.id) ?? []).filter((fc) =>
      visibleSet.has(fc.childId)
    );
    if (partners.length === 0 && childLinks.length === 0) continue;

    const distinctChildren = new Set<string>();
    for (const fc of childLinks) distinctChildren.add(fc.childId);

    // Suppress orphan single-child phantom family entirely.
    if (partners.length === 0 && distinctChildren.size < 2) continue;
    // Suppress childless single-partner phantom union dot.
    if (partners.length === 1 && childLinks.length === 0) continue;

    const uLevel =
      partners.length > 0
        ? levelsMap.get(partners[0]) ?? 0
        : (levelsMap.get(childLinks[0].childId) ?? 0) - 1;

    let isBridge = false;
    if (partners.length === 2) {
      const ax = autoX.get(partners[0]) ?? 0;
      const bx = autoX.get(partners[1]) ?? 0;
      const lvl1 = levelsMap.get(partners[0]) ?? 0;
      const lvl2 = levelsMap.get(partners[1]) ?? 0;
      const direct =
        Math.abs(bx - ax) <= CARD_WIDTH + SPOUSE_GAP + 8 && lvl1 === lvl2;
      isBridge = !direct;
    }

    const runtime: FamilyRuntime = {
      family: fam,
      familyId: fam.id,
      partners,
      childLinks,
      uLevel,
      isBridge,
      standardMidY: null,
    };
    families.push(runtime);
    familyById.set(runtime.familyId, runtime);
  }

  // Lane interval collection for standard downward families only.
  const intervalsByLevel = new Map<number, LaneInterval[]>();
  for (const rt of families) {
    if (rt.partners.length === 0) continue; // orphan sibling bracket
    if (rt.childLinks.length === 0) continue;
    if (rt.partners.length === 2 && rt.isBridge) continue;

    let uxAuto: number;
    if (rt.partners.length === 2) {
      uxAuto =
        ((autoX.get(rt.partners[0]) ?? 0) + (autoX.get(rt.partners[1]) ?? 0)) / 2;
    } else {
      uxAuto = autoX.get(rt.partners[0]) ?? 0;
    }

    let rawMin = uxAuto;
    let rawMax = uxAuto;
    for (const fc of rt.childLinks) {
      const cx = autoX.get(fc.childId) ?? uxAuto;
      if (cx < rawMin) rawMin = cx;
      if (cx > rawMax) rawMax = cx;
    }
    const rawSpan = rawMax - rawMin;
    if (rawSpan < 2) continue;

    const interval: LaneInterval = {
      familyId: rt.familyId,
      spanMin: rawMin - 8,
      spanMax: rawMax + 8,
    };
    const arr = intervalsByLevel.get(rt.uLevel);
    if (arr) arr.push(interval);
    else intervalsByLevel.set(rt.uLevel, [interval]);
  }

  // First-Fit greedy interval coloring per parent row level.
  const laneIndexByFamily = new Map<string, number>();
  const laneCountByLevel = new Map<number, number>();
  const laneLevels = Array.from(intervalsByLevel.keys()).sort((a, b) => a - b);
  for (const lvl of laneLevels) {
    const intervals = intervalsByLevel.get(lvl)!;
    intervals.sort(
      (a, b) =>
        a.spanMin - b.spanMin ||
        a.spanMax - b.spanMax ||
        a.familyId.localeCompare(b.familyId)
    );
    const lanes: LaneInterval[][] = [];
    for (const iv of intervals) {
      let placed = -1;
      for (let li = 0; li < lanes.length; li++) {
        let conflict = false;
        for (const other of lanes[li]) {
          if (
            iv.spanMin < other.spanMax + LANE_PAD_X &&
            other.spanMin < iv.spanMax + LANE_PAD_X
          ) {
            conflict = true;
            break;
          }
        }
        if (!conflict) {
          placed = li;
          break;
        }
      }
      if (placed === -1) {
        placed = lanes.length;
        lanes.push([]);
      }
      lanes[placed].push(iv);
      laneIndexByFamily.set(iv.familyId, placed);
    }
    laneCountByLevel.set(lvl, lanes.length);
  }

  // Cumulative rowY per level (auto phase only).
  const minLevel = sortedLevels.length > 0 ? sortedLevels[0] : 0;
  const maxLevel = sortedLevels.length > 0 ? sortedLevels[sortedLevels.length - 1] : 0;
  const rowY = new Map<number, number>();
  let curY = 0;
  for (let lvl = minLevel; lvl <= maxLevel; lvl++) {
    rowY.set(lvl, curY);
    const laneCount = laneCountByLevel.get(lvl) ?? 0;
    curY += CARD_HEIGHT + corridorHeight(laneCount);
  }
  const focalLevel = levelsMap.get(focalId) ?? 0;
  const focalRowY = rowY.get(focalLevel) ?? 0;
  for (let lvl = minLevel; lvl <= maxLevel; lvl++) {
    rowY.set(lvl, (rowY.get(lvl) ?? 0) - focalRowY);
  }

  // Assign lane midY values within each corridor.
  for (const lvl of laneLevels) {
    const laneCount = laneCountByLevel.get(lvl) ?? 0;
    if (laneCount <= 0) continue;
    const rowYHere = rowY.get(lvl) ?? 0;
    const nextRowY = rowY.get(lvl + 1) ?? rowYHere + LEVEL_HEIGHT;
    const corridorTop = rowYHere + CARD_HEIGHT / 2 + CORRIDOR_MARGIN_Y;
    const corridorBottom = nextRowY - CARD_HEIGHT / 2 - CORRIDOR_MARGIN_Y;
    const available = Math.max(0, corridorBottom - corridorTop);

    const laneY: number[] = [];
    if (laneCount <= MAX_LANES_FOR_HEIGHT) {
      const blockHeight = (laneCount - 1) * MIN_LANE_SPACING;
      const blockTop = corridorTop + (available - blockHeight) / 2;
      for (let li = 0; li < laneCount; li++) {
        laneY.push(blockTop + li * MIN_LANE_SPACING);
      }
    } else {
      const spacing = available / (laneCount - 1);
      for (let li = 0; li < laneCount; li++) {
        laneY.push(corridorTop + li * spacing);
      }
    }

    for (const rt of families) {
      if (rt.uLevel !== lvl) continue;
      const laneIdx = laneIndexByFamily.get(rt.familyId);
      if (laneIdx === undefined) continue;
      rt.standardMidY = laneY[laneIdx] ?? corridorTop;
    }
  }

  const autoPositions = new Map<string, NodePoint>();
  for (const id of visibleSet) {
    const lvl = levelsMap.get(id) ?? 0;
    autoPositions.set(id, {
      x: autoX.get(id) ?? 0,
      y: rowY.get(lvl) ?? 0,
    });
  }

  const personFamilyIds = new Map<string, Set<string>>();
  const addPersonFamily = (pid: string, fid: string) => {
    let set = personFamilyIds.get(pid);
    if (!set) {
      set = new Set<string>();
      personFamilyIds.set(pid, set);
    }
    set.add(fid);
  };
  for (const rt of families) {
    for (const pid of rt.partners) addPersonFamily(pid, rt.familyId);
    for (const fc of rt.childLinks) addPersonFamily(fc.childId, rt.familyId);
  }

  // Deterministic multi-parent entry/badge offsets sorted by familyId.
  const familiesByChild = new Map<string, string[]>();
  for (const rt of families) {
    const seenChild = new Set<string>();
    for (const fc of rt.childLinks) {
      if (seenChild.has(fc.childId)) continue;
      seenChild.add(fc.childId);
      const arr = familiesByChild.get(fc.childId);
      if (arr) arr.push(rt.familyId);
      else familiesByChild.set(fc.childId, [rt.familyId]);
    }
  }
  const entryOffsetByChild = new Map<string, Map<string, number>>();
  for (const [childId, famIds] of familiesByChild.entries()) {
    if (famIds.length < 2) continue;
    const sorted = [...famIds].sort((a, b) => a.localeCompare(b));
    const offsets = new Map<string, number>();
    const n = sorted.length;
    for (let i = 0; i < n; i++) {
      offsets.set(
        sorted[i],
        (i - (n - 1) / 2) * MULTI_PARENT_ENTRY_STEP
      );
    }
    entryOffsetByChild.set(childId, offsets);
  }

  return {
    index,
    focalId,
    levelsMap,
    visibleSet,
    autoPositions,
    families,
    familyById,
    personFamilyIds,
    entryOffsetByChild,
  };
}

interface GeometryResult {
  unions: LayoutUnion[];
  edges: LayoutEdge[];
  extentPoints: NodePoint[];
}

function cubicMidpoint(
  p0: NodePoint,
  p1: NodePoint,
  p2: NodePoint,
  p3: NodePoint
): NodePoint {
  // t = 0.5: (P0 + 3P1 + 3P2 + P3) / 8
  return {
    x: (p0.x + 3 * p1.x + 3 * p2.x + p3.x) / 8,
    y: (p0.y + 3 * p1.y + 3 * p2.y + p3.y) / 8,
  };
}

interface CardFace {
  x: number;
  y: number;
  nx: number; // outward normal x
  ny: number; // outward normal y
}

function nearestCardFace(
  cx: number,
  cy: number,
  targetX: number,
  targetY: number
): CardFace {
  const dx = targetX - cx;
  const dy = targetY - cy;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) {
    return { x: cx, y: cy + CARD_HEIGHT / 2, nx: 0, ny: 1 };
  }
  if (Math.abs(dx) / (CARD_WIDTH / 2) >= Math.abs(dy) / (CARD_HEIGHT / 2)) {
    if (dx >= 0) {
      return { x: cx + CARD_WIDTH / 2, y: cy, nx: 1, ny: 0 };
    }
    return { x: cx - CARD_WIDTH / 2, y: cy, nx: -1, ny: 0 };
  }
  if (dy >= 0) {
    return { x: cx, y: cy + CARD_HEIGHT / 2, nx: 0, ny: 1 };
  }
  return { x: cx, y: cy - CARD_HEIGHT / 2, nx: 0, ny: -1 };
}

function childEntryGeometry(
  childCx: number,
  childCy: number,
  sourceX: number,
  sourceY: number,
  offset: number
): {
  entry: NodePoint;
  normal: NodePoint;
  badge: NodePoint;
} {
  const dx = sourceX - childCx;
  const dy = sourceY - childCy;
  const horizontal =
    Math.abs(dx) / (CARD_WIDTH / 2) >= Math.abs(dy) / (CARD_HEIGHT / 2);

  if (horizontal) {
    if (dx < 0) {
      // entering from left side
      const ex = childCx - CARD_WIDTH / 2;
      const ey = childCy + offset;
      return {
        entry: { x: ex, y: ey },
        normal: { x: -1, y: 0 },
        badge: { x: ex - 14, y: ey },
      };
    }
    const ex = childCx + CARD_WIDTH / 2;
    const ey = childCy + offset;
    return {
      entry: { x: ex, y: ey },
      normal: { x: 1, y: 0 },
      badge: { x: ex + 14, y: ey },
    };
  }

  if (dy < 0) {
    // entering from top side
    const ex = childCx + offset;
    const ey = childCy - CARD_HEIGHT / 2;
    return {
      entry: { x: ex, y: ey },
      normal: { x: 0, y: -1 },
      badge: { x: ex, y: ey - 14 },
    };
  }
  const ex = childCx + offset;
  const ey = childCy + CARD_HEIGHT / 2;
  return {
    entry: { x: ex, y: ey },
    normal: { x: 0, y: 1 },
    badge: { x: ex, y: ey + 14 },
  };
}

function computeGeometryForFamilies(
  context: LayoutContext,
  familyIds: Iterable<string>,
  positions: ReadonlyMap<string, NodePoint>,
  manualPersonIds: ReadonlySet<string>
): GeometryResult {
  const unions: LayoutUnion[] = [];
  const edges: LayoutEdge[] = [];
  const extentPoints: NodePoint[] = [];

  const getPos = (id: string): NodePoint => {
    const p = positions.get(id) ?? context.autoPositions.get(id);
    return p ? { x: p.x, y: p.y } : { x: 0, y: 0 };
  };

  for (const familyId of familyIds) {
    const rt = context.familyById.get(familyId);
    if (!rt) continue;
    const fam = rt.family;
    const partners = rt.partners;
    const childLinks = rt.childLinks;

    let isAdaptive = false;
    for (const pid of partners) {
      if (manualPersonIds.has(pid)) {
        isAdaptive = true;
        break;
      }
    }
    if (!isAdaptive) {
      for (const fc of childLinks) {
        if (manualPersonIds.has(fc.childId)) {
          isAdaptive = true;
          break;
        }
      }
    }

    let ux = 0;
    let uy = 0;
    let uLevel = rt.uLevel;
    let singleUnionNormal: NodePoint | null = null;

    if (partners.length === 2) {
      const pos1 = getPos(partners[0]);
      const pos2 = getPos(partners[1]);
      const x1 = pos1.x;
      const y1 = pos1.y;
      const x2 = pos2.x;
      const y2 = pos2.y;
      uLevel = context.levelsMap.get(partners[0]) ?? rt.uLevel;

      if (isAdaptive) {
        const overlaps =
          Math.abs(x2 - x1) < CARD_WIDTH && Math.abs(y2 - y1) < CARD_HEIGHT;
        let path: string;
        let labelX: number;
        let labelY: number;

        if (overlaps) {
          path = `M ${x1} ${y1} L ${x2} ${y2}`;
          ux = (x1 + x2) / 2;
          uy = (y1 + y2) / 2;
          labelX = ux;
          labelY = uy - 12;
        } else {
          const gapX = Math.abs(x2 - x1) - CARD_WIDTH;
          const gapY = Math.abs(y2 - y1) - CARD_HEIGHT;
          const horizontal = gapX >= gapY;
          let p0: NodePoint;
          let p3: NodePoint;
          let c1: NodePoint;
          let c2: NodePoint;
          if (horizontal) {
            const dir = x2 >= x1 ? 1 : -1;
            p0 = { x: x1 + dir * (CARD_WIDTH / 2), y: y1 };
            p3 = { x: x2 - dir * (CARD_WIDTH / 2), y: y2 };
            const gap = Math.abs(p3.x - p0.x);
            const k = Math.min(90, Math.max(0, gap * 0.45));
            c1 = { x: p0.x + dir * k, y: p0.y };
            c2 = { x: p3.x - dir * k, y: p3.y };
          } else {
            const dir = y2 >= y1 ? 1 : -1;
            p0 = { x: x1, y: y1 + dir * (CARD_HEIGHT / 2) };
            p3 = { x: x2, y: y2 - dir * (CARD_HEIGHT / 2) };
            const gap = Math.abs(p3.y - p0.y);
            const k = Math.min(90, Math.max(0, gap * 0.45));
            c1 = { x: p0.x, y: p0.y + dir * k };
            c2 = { x: p3.x, y: p3.y - dir * k };
          }
          path = `M ${p0.x} ${p0.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p3.x} ${p3.y}`;
          const mid = cubicMidpoint(p0, c1, c2, p3);
          ux = mid.x;
          uy = mid.y;
          extentPoints.push(c1, c2);
          if (horizontal) {
            labelX = ux;
            labelY = uy - 12;
          } else {
            labelX = ux + 12;
            labelY = uy;
          }
        }
        extentPoints.push({ x: ux, y: uy });

        edges.push({
          id: `spouse:${fam.id}`,
          kind: "spouse",
          familyId: fam.id,
          sourceId: partners[0],
          targetId: partners[1],
          path,
          unionType: fam.unionType,
          label: spouseEdgeLabel(fam),
          labelX,
          labelY,
        });
      } else {
        const dist = Math.abs(x2 - x1);
        const isDirect =
          dist <= CARD_WIDTH + SPOUSE_GAP + 8 && Math.abs(y1 - y2) < 1;
        const leftX = Math.min(x1, x2) + CARD_WIDTH / 2;
        const rightX = Math.max(x1, x2) - CARD_WIDTH / 2;
        const label = spouseEdgeLabel(fam);

        if (isDirect) {
          ux = (x1 + x2) / 2;
          uy = y1;
          edges.push({
            id: `spouse:${fam.id}`,
            kind: "spouse",
            familyId: fam.id,
            sourceId: partners[0],
            targetId: partners[1],
            path: `M ${leftX} ${y1} L ${rightX} ${y2}`,
            unionType: fam.unionType,
            label,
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
            sourceId: partners[0],
            targetId: partners[1],
            path: `M ${x1} ${y1 - CARD_HEIGHT / 2} L ${x1} ${bridgeY + 8} Q ${x1} ${bridgeY} ${x1 + (x2 > x1 ? 8 : -8)} ${bridgeY} L ${x2 - (x2 > x1 ? 8 : -8)} ${bridgeY} Q ${x2} ${bridgeY} ${x2} ${bridgeY + 8} L ${x2} ${y2 - CARD_HEIGHT / 2}`,
            unionType: fam.unionType,
            label,
            labelX: ux,
            labelY: bridgeY - 8,
          });
        }
        extentPoints.push({ x: ux, y: uy });
      }
    } else if (partners.length === 1) {
      const pos1 = getPos(partners[0]);
      ux = pos1.x;
      uLevel = context.levelsMap.get(partners[0]) ?? rt.uLevel;
      if (isAdaptive) {
        let sumX = 0;
        let sumY = 0;
        let count = 0;
        for (const fc of childLinks) {
          const cp = getPos(fc.childId);
          sumX += cp.x;
          sumY += cp.y;
          count += 1;
        }
        const targetX = count > 0 ? sumX / count : pos1.x;
        const targetY = count > 0 ? sumY / count : pos1.y + CARD_HEIGHT / 2;
        const face = nearestCardFace(pos1.x, pos1.y, targetX, targetY);
        ux = face.x;
        uy = face.y;
        singleUnionNormal = { x: face.nx, y: face.ny };
      } else {
        uy = pos1.y + CARD_HEIGHT / 2;
      }
      extentPoints.push({ x: ux, y: uy });
    } else {
      // Parentless sibling bracket family (>= 2 visible children)
      let sumX = 0;
      let minTop = Infinity;
      for (const fc of childLinks) {
        const cp = getPos(fc.childId);
        sumX += cp.x;
        const top = cp.y - CARD_HEIGHT / 2;
        if (top < minTop) minTop = top;
      }
      ux = childLinks.length > 0 ? sumX / childLinks.length : 0;
      uy = (Number.isFinite(minTop) ? minTop : 0) - 36;
      uLevel = rt.uLevel;
      extentPoints.push({ x: ux, y: uy });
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

    for (const fc of childLinks) {
      const childPos = getPos(fc.childId);
      const offsetMap = context.entryOffsetByChild.get(fc.childId);
      const entryOffset = offsetMap?.get(fam.id) ?? 0;
      const lbl = relationLabel(fc.relationType);

      if (isAdaptive) {
        const entryGeom = childEntryGeometry(
          childPos.x,
          childPos.y,
          ux,
          uy,
          entryOffset
        );
        const S: NodePoint = { x: ux, y: uy };
        const E = entryGeom.entry;
        const dist = Math.hypot(E.x - S.x, E.y - S.y);
        const baseK = Math.min(90, Math.max(40, dist * 0.4));
        const k = Math.min(baseK, dist * 0.5);

        let sdx: number;
        let sdy: number;
        if (singleUnionNormal) {
          sdx = singleUnionNormal.x;
          sdy = singleUnionNormal.y;
        } else if (dist > 1e-6) {
          sdx = (E.x - S.x) / dist;
          sdy = (E.y - S.y) / dist;
        } else {
          sdx = 0;
          sdy = 1;
        }
        const c1: NodePoint = { x: S.x + sdx * k, y: S.y + sdy * k };
        const c2: NodePoint = {
          x: E.x + entryGeom.normal.x * k,
          y: E.y + entryGeom.normal.y * k,
        };
        extentPoints.push(c1, c2);
        const path = `M ${S.x} ${S.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${E.x} ${E.y}`;

        edges.push({
          id: `pc:${fam.id}:${fc.childId}`,
          kind: "parent_child",
          familyId: fam.id,
          sourceId: fam.id,
          targetId: fc.childId,
          path,
          relationType: fc.relationType,
          label: lbl,
          labelX: entryGeom.badge.x,
          labelY: entryGeom.badge.y,
        });
      } else {
        const cx = childPos.x + entryOffset;
        const topY = childPos.y - CARD_HEIGHT / 2;
        const startY = uy;
        const dx = cx - ux;
        let path: string;

        if (Math.abs(dx) < 2) {
          path = `M ${ux} ${startY} L ${cx} ${topY}`;
        } else {
          const midY =
            rt.standardMidY ??
            startY + Math.max(24, (topY - startY) * 0.56);
          const r = Math.max(
            0,
            Math.min(
              8,
              Math.abs(dx) / 2,
              Math.abs(midY - startY) / 2,
              Math.abs(topY - midY) / 2
            )
          );
          const sxSign = dx >= 0 ? 1 : -1;
          const topSign = midY >= startY ? 1 : -1;
          const bottomSign = topY >= midY ? 1 : -1;
          path = `M ${ux} ${startY} L ${ux} ${midY - topSign * r} Q ${ux} ${midY} ${ux + sxSign * r} ${midY} L ${cx - sxSign * r} ${midY} Q ${cx} ${midY} ${cx} ${midY + bottomSign * r} L ${cx} ${topY}`;
        }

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
          labelY: topY - 12,
        });
      }
    }
  }

  return { unions, edges, extentPoints };
}

export interface IncrementalGeometryUpdate {
  unions: LayoutUnion[];
  edges: LayoutEdge[];
}

export interface IncrementalLayoutUpdater {
  readonly focalNodeId: string | null;
  readonly autoPositions: Record<string, NodePoint>;
  buildLayout: (
    manualPositions?: Readonly<Record<string, NodePoint>>
  ) => LayoutResult;
  getAffectedFamilyIds: (personIds: Iterable<string>) => string[];
  computeGeometry: (
    familyIds: Iterable<string>,
    positions: ReadonlyMap<string, NodePoint>,
    manualPersonIds: ReadonlySet<string>
  ) => IncrementalGeometryUpdate;
}

function buildLayoutFromContext(
  context: LayoutContext | null,
  collapsedNodeIds: ReadonlySet<string>,
  manualPositions?: Readonly<Record<string, NodePoint>>
): LayoutResult {
  if (!context) {
    return {
      nodes: [],
      unions: [],
      edges: [],
      bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, height: 0 },
      focalNodeId: null,
      autoPositions: {},
    };
  }

  const { index, focalId, levelsMap, visibleSet, autoPositions, families } =
    context;

  const effectivePositions = new Map<string, NodePoint>();
  const manualIds = new Set<string>();
  for (const id of visibleSet) {
    const auto = autoPositions.get(id) ?? { x: 0, y: 0 };
    const manual = manualPositions?.[id];
    if (
      manual &&
      Number.isFinite(manual.x) &&
      Number.isFinite(manual.y)
    ) {
      effectivePositions.set(id, { x: manual.x, y: manual.y });
      manualIds.add(id);
    } else {
      effectivePositions.set(id, { x: auto.x, y: auto.y });
    }
  }

  const nodes: LayoutNode[] = [];
  for (const id of visibleSet) {
    const person = index.persons.get(id)!;
    const pos = effectivePositions.get(id)!;
    const isCollapsed = collapsedNodeIds.has(id);
    const collapsible = hasAnyChildren(id, index);
    const hiddenDescendantCount = isCollapsed
      ? countHiddenDescendants(id, index, visibleSet)
      : 0;
    nodes.push({
      person,
      x: pos.x,
      y: pos.y,
      level: levelsMap.get(id) ?? 0,
      isFocal: id === focalId,
      isCollapsed,
      hasCollapsibleChildren: collapsible,
      hiddenDescendantCount,
    });
  }

  const allFamilyIds = families.map((f) => f.familyId);
  const geometry = computeGeometryForFamilies(
    context,
    allFamilyIds,
    effectivePositions,
    manualIds
  );

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    if (n.x - CARD_WIDTH / 2 < minX) minX = n.x - CARD_WIDTH / 2;
    if (n.x + CARD_WIDTH / 2 > maxX) maxX = n.x + CARD_WIDTH / 2;
    if (n.y - CARD_HEIGHT / 2 < minY) minY = n.y - CARD_HEIGHT / 2;
    if (n.y + CARD_HEIGHT / 2 > maxY) maxY = n.y + CARD_HEIGHT / 2;
  }
  for (const u of geometry.unions) {
    if (u.x < minX) minX = u.x;
    if (u.x > maxX) maxX = u.x;
    if (u.y < minY) minY = u.y;
    if (u.y > maxY) maxY = u.y;
  }
  for (const p of geometry.extentPoints) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = 0;
    minY = 0;
    maxY = 0;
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

  const autoPositionsObj: Record<string, NodePoint> = {};
  for (const [id, p] of autoPositions) {
    autoPositionsObj[id] = { x: p.x, y: p.y };
  }

  return {
    nodes,
    unions: geometry.unions,
    edges: geometry.edges,
    bounds,
    focalNodeId: focalId,
    autoPositions: autoPositionsObj,
  };
}

export function createIncrementalLayoutUpdater(
  graph: GenealogyGraph,
  options: LayoutOptions
): IncrementalLayoutUpdater {
  const context = buildAutoLayoutContext(graph, options);

  if (!context) {
    return {
      focalNodeId: null,
      autoPositions: {},
      buildLayout: () =>
        buildLayoutFromContext(null, options.collapsedNodeIds),
      getAffectedFamilyIds: () => [],
      computeGeometry: () => ({ unions: [], edges: [] }),
    };
  }

  const autoPositions: Record<string, NodePoint> = {};
  for (const [id, p] of context.autoPositions) {
    autoPositions[id] = { x: p.x, y: p.y };
  }

  return {
    focalNodeId: context.focalId,
    autoPositions,
    buildLayout: (manualPositions) =>
      buildLayoutFromContext(
        context,
        options.collapsedNodeIds,
        manualPositions
      ),
    getAffectedFamilyIds: (personIds: Iterable<string>) => {
      const out = new Set<string>();
      for (const pid of personIds) {
        const fams = context.personFamilyIds.get(pid);
        if (!fams) continue;
        for (const fid of fams) out.add(fid);
      }
      return Array.from(out).sort((a, b) => a.localeCompare(b));
    },
    computeGeometry: (familyIds, positions, manualPersonIds) => {
      const res = computeGeometryForFamilies(
        context,
        familyIds,
        positions,
        manualPersonIds
      );
      return { unions: res.unions, edges: res.edges };
    },
  };
}

export function computeDagLayout(
  graph: GenealogyGraph,
  options: LayoutOptions
): LayoutResult {
  const context = buildAutoLayoutContext(graph, options);
  return buildLayoutFromContext(
    context,
    options.collapsedNodeIds,
    options.manualPositions
  );
}

export interface QuickAddSpawnParams {
  graph: GenealogyGraph;
  layoutOptions: {
    focalPersonId: string | null;
    treeMode: TreeMode;
    ancestorDepth: number;
    descendantDepth: number;
    collapsedNodeIds: ReadonlySet<string>;
  };
  manualPositions?: Readonly<Record<string, NodePoint>>;
  createdPersonId: string;
  anchorPersonId: string;
  kind: QuickRelationKind;
  family: Family;
}

const SPAWN_OVERLAP_PAD = 16;

export function computeQuickAddSpawnPosition(
  params: QuickAddSpawnParams
): NodePoint | null {
  const {
    graph,
    layoutOptions,
    manualPositions,
    createdPersonId,
    anchorPersonId,
    kind,
    family,
  } = params;
  const overrides = manualPositions ?? {};

  const layout = computeDagLayout(graph, {
    ...layoutOptions,
    manualPositions: overrides,
  });

  const nodeById = new Map<string, LayoutNode>();
  for (const n of layout.nodes) nodeById.set(n.person.id, n);

  const created = nodeById.get(createdPersonId);
  const anchor = nodeById.get(anchorPersonId);
  if (!created || !anchor) return null;

  const familyMemberIds = new Set<string>();
  if (family.partner1Id) familyMemberIds.add(family.partner1Id);
  if (family.partner2Id) familyMemberIds.add(family.partner2Id);
  for (const fc of graph.familyChildren) {
    if (fc.deletedAt === null && fc.familyId === family.id) {
      familyMemberIds.add(fc.childId);
    }
  }
  let hasManualOverride =
    overrides[anchorPersonId] !== undefined ||
    overrides[createdPersonId] !== undefined;
  if (!hasManualOverride) {
    for (const id of familyMemberIds) {
      if (overrides[id] !== undefined) {
        hasManualOverride = true;
        break;
      }
    }
  }

  const overlapsAt = (x: number, y: number): boolean => {
    for (const n of layout.nodes) {
      if (n.person.id === createdPersonId) continue;
      if (
        Math.abs(n.x - x) < CARD_WIDTH + SPAWN_OVERLAP_PAD &&
        Math.abs(n.y - y) < CARD_HEIGHT + SPAWN_OVERLAP_PAD
      ) {
        return true;
      }
    }
    return false;
  };

  if (!hasManualOverride && !overlapsAt(created.x, created.y)) {
    return null;
  }

  const pickRightThenLeft = (
    baseX: number,
    baseY: number,
    gap: number
  ): NodePoint => {
    const right = { x: baseX + gap, y: baseY };
    if (!overlapsAt(right.x, right.y)) return right;
    const left = { x: baseX - gap, y: baseY };
    if (!overlapsAt(left.x, left.y)) return left;
    return right;
  };

  let candidate: NodePoint;

  if (kind === "spouse") {
    candidate = pickRightThenLeft(
      anchor.x,
      anchor.y,
      CARD_WIDTH + SPOUSE_GAP
    );
  } else if (kind === "sibling") {
    candidate = pickRightThenLeft(
      anchor.x,
      anchor.y,
      CARD_WIDTH + UNIT_GAP
    );
  } else if (kind === "parents") {
    const partnerIds = [family.partner1Id, family.partner2Id].filter(
      (id): id is string => Boolean(id) && id !== createdPersonId
    );
    let otherParent: LayoutNode | null = null;
    for (const id of partnerIds) {
      const n = nodeById.get(id);
      if (n) {
        otherParent = n;
        break;
      }
    }
    if (otherParent) {
      candidate = {
        x: otherParent.x + CARD_WIDTH + SPOUSE_GAP,
        y: otherParent.y,
      };
    } else {
      candidate = { x: anchor.x, y: anchor.y - LEVEL_HEIGHT };
    }
  } else {
    const partnerIds = [family.partner1Id, family.partner2Id].filter(
      (id): id is string => Boolean(id)
    );
    const visiblePartners: LayoutNode[] = [];
    for (const id of partnerIds) {
      const n = nodeById.get(id);
      if (n) visiblePartners.push(n);
    }
    const partnersForLayout =
      visiblePartners.length > 0 ? visiblePartners : [anchor];

    const siblings: LayoutNode[] = [];
    for (const fc of graph.familyChildren) {
      if (
        fc.deletedAt === null &&
        fc.familyId === family.id &&
        fc.childId !== createdPersonId
      ) {
        const n = nodeById.get(fc.childId);
        if (n) siblings.push(n);
      }
    }

    if (siblings.length > 0) {
      let rightmost = siblings[0];
      for (const s of siblings) {
        if (s.x > rightmost.x) rightmost = s;
      }
      candidate = {
        x: rightmost.x + CARD_WIDTH + UNIT_GAP,
        y: rightmost.y,
      };
    } else {
      let sumX = 0;
      let maxY = -Infinity;
      for (const p of partnersForLayout) {
        sumX += p.x;
        if (p.y > maxY) maxY = p.y;
      }
      candidate = {
        x: sumX / partnersForLayout.length,
        y: maxY + LEVEL_HEIGHT,
      };
    }
  }

  // Resolve any remaining horizontal overlap by stepping outward.
  let resolved = candidate;
  if (overlapsAt(resolved.x, resolved.y)) {
    const step = CARD_WIDTH + SPOUSE_GAP;
    const maxSteps = layout.nodes.length + 4;
    let found = false;
    for (let k = 1; k <= maxSteps; k++) {
      const right = { x: candidate.x + k * step, y: candidate.y };
      if (!overlapsAt(right.x, right.y)) {
        resolved = right;
        found = true;
        break;
      }
      const left = { x: candidate.x - k * step, y: candidate.y };
      if (!overlapsAt(left.x, left.y)) {
        resolved = left;
        found = true;
        break;
      }
    }
    if (!found) {
      resolved = { x: candidate.x + (maxSteps + 1) * step, y: candidate.y };
    }
  }

  return { x: resolved.x, y: resolved.y };
}
