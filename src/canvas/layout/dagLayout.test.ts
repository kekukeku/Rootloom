import { describe, expect, it } from "vitest";

import type { Family, FamilyChild, Person } from "../../types/domain";
import type { GenealogyGraph, LayoutNode } from "../../types/graph";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  LEVEL_HEIGHT,
  SPOUSE_GAP,
  UNIT_GAP,
  computeDagLayout,
  computeQuickAddSpawnPosition,
  createIncrementalLayoutUpdater,
} from "./dagLayout";

function makePerson(
  id: string,
  givenName: string,
  gender: Person["gender"] = "M",
  gen = 1
): Person {
  return {
    id,
    surname: "林",
    middleName: null,
    givenName,
    courtesyName: null,
    artName: null,
    gender,
    generationNum: gen,
    generationChar: null,
    branchName: "本支",
    birthDate: null,
    deathDate: null,
    isLiving: true,
    birthPlace: null,
    burialPlace: null,
    avatarAssetHash: null,
    lifePhotoHashes: [],
    foreignName1: null,
    foreignName2: null,
    alias: null,
    currentResidence: null,
    occupation: null,
    organization: null,
    jobTitle: null,
    highestEducation: null,
    almaMater: null,
    phone1: null,
    phone2: null,
    email1: null,
    email2: null,
    imAccount1: null,
    imAccount2: null,
    imAccount3: null,
    socialUrl1: null,
    socialUrl2: null,
    bloodType: null,
    religion: null,
    notes: null,
    bioMarkdown: "",
    customFields: {},
    updatedAt: 1,
    deletedAt: null,
    deviceId: "test",
  };
}

function makeFamily(
  id: string,
  p1: string | null,
  p2: string | null,
  unionType: Family["unionType"] = "marriage"
): Family {
  return {
    id,
    partner1Id: p1,
    partner2Id: p2,
    unionType,
    startDate: null,
    endDate: null,
    notes: "",
    updatedAt: 1,
    deletedAt: null,
    deviceId: "test",
  };
}

function makeChild(
  familyId: string,
  childId: string,
  relationType: FamilyChild["relationType"] = "biological",
  birthOrder = 1
): FamilyChild {
  return {
    familyId,
    childId,
    relationType,
    birthOrder,
    updatedAt: 1,
    deletedAt: null,
    deviceId: "test",
  };
}

function makeGraph(
  persons: Person[],
  families: Family[],
  familyChildren: FamilyChild[]
): GenealogyGraph {
  return {
    meta: {
      familyName: "测试家族",
      hallName: "测试堂",
      ancestralHome: "苏州",
      generationPoem: "甲乙丙丁戊",
      generationOffset: 1,
      notes: "",
      updatedAt: 1,
      deviceId: "test",
    },
    persons,
    families,
    familyChildren,
    events: [],
    mediaAssets: [],
    suggestedFocalId: persons[0]?.id ?? null,
  };
}

function assertNoOverlaps(nodes: LayoutNode[]): void {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const overlapX = Math.abs(a.x - b.x) < CARD_WIDTH;
      const overlapY = Math.abs(a.y - b.y) < CARD_HEIGHT;
      if (overlapX && overlapY) {
        expect(
          false,
          `Overlap detected between ${a.person.id} (${a.x}, ${a.y}) and ${b.person.id} (${b.x}, ${b.y})`
        ).toBe(true);
      }
    }
  }
}

describe("computeDagLayout", () => {
  it("handles an empty graph cleanly", () => {
    const res = computeDagLayout(makeGraph([], [], []), {
      focalPersonId: null,
      treeMode: "hourglass",
      ancestorDepth: 3,
      descendantDepth: 3,
      collapsedNodeIds: new Set(),
    });
    expect(res.nodes).toHaveLength(0);
    expect(res.edges).toHaveLength(0);
    expect(res.focalNodeId).toBeNull();
  });

  it("lays out remarriage and heir_in adoption with zero overlaps", () => {
    const persons = [
      makePerson("g1m", "祖", "M", 1),
      makePerson("g1f", "祖妣", "F", 1),
      makePerson("p1", "长子", "M", 2),
      makePerson("s1", "元配", "F", 2),
      makePerson("s2", "继配", "F", 2),
      makePerson("p2", "次子", "M", 2),
      makePerson("s3", "次配", "F", 2),
      makePerson("c1", "延书", "M", 3),
      makePerson("c2", "延松", "M", 3),
      makePerson("c3", "延清", "M", 3),
    ];
    const families = [
      makeFamily("f0", "g1m", "g1f"),
      makeFamily("f1", "p1", "s1", "widowed"),
      makeFamily("f2", "p1", "s2", "marriage"),
      makeFamily("f3", "p2", "s3"),
    ];
    const links = [
      makeChild("f0", "p1", "biological", 1),
      makeChild("f0", "p2", "biological", 2),
      makeChild("f1", "c1", "biological", 1),
      makeChild("f1", "c2", "biological", 2),
      makeChild("f2", "c3", "biological", 1),
      makeChild("f3", "c2", "heir_in", 1),
    ];

    const res = computeDagLayout(makeGraph(persons, families, links), {
      focalPersonId: "p1",
      treeMode: "hourglass",
      ancestorDepth: 2,
      descendantDepth: 2,
      collapsedNodeIds: new Set(),
    });

    expect(res.nodes.length).toBe(10);
    assertNoOverlaps(res.nodes);

    const heirEdge = res.edges.find(
      (e) => e.familyId === "f3" && e.targetId === "c2"
    );
    expect(heirEdge).toBeDefined();
    expect(heirEdge?.label).toBe("嗣");
  });

  it("respects pagoda mode (no ancestors above focal)", () => {
    const persons = [
      makePerson("parent", "父", "M", 1),
      makePerson("focal", "己", "M", 2),
      makePerson("child", "子", "M", 3),
    ];
    const families = [
      makeFamily("f1", "parent", null),
      makeFamily("f2", "focal", null),
    ];
    const links = [
      makeChild("f1", "focal"),
      makeChild("f2", "child"),
    ];

    const res = computeDagLayout(makeGraph(persons, families, links), {
      focalPersonId: "focal",
      treeMode: "pagoda",
      ancestorDepth: 4,
      descendantDepth: 3,
      collapsedNodeIds: new Set(),
    });

    const ids = new Set(res.nodes.map((n) => n.person.id));
    expect(ids.has("parent")).toBe(false);
    expect(ids.has("focal")).toBe(true);
    expect(ids.has("child")).toBe(true);
  });

  it("collapses branches and reports hidden descendant count", () => {
    const persons = [
      makePerson("a", "祖", "M", 1),
      makePerson("b", "父", "M", 2),
      makePerson("c", "孙", "M", 3),
      makePerson("d", "曾孙", "M", 4),
    ];
    const families = [
      makeFamily("f1", "a", null),
      makeFamily("f2", "b", null),
      makeFamily("f3", "c", null),
    ];
    const links = [
      makeChild("f1", "b"),
      makeChild("f2", "c"),
      makeChild("f3", "d"),
    ];

    const res = computeDagLayout(makeGraph(persons, families, links), {
      focalPersonId: "a",
      treeMode: "pagoda",
      ancestorDepth: 2,
      descendantDepth: 5,
      collapsedNodeIds: new Set(["b"]),
    });

    const ids = new Set(res.nodes.map((n) => n.person.id));
    expect(ids.has("b")).toBe(true);
    expect(ids.has("c")).toBe(false);
    expect(ids.has("d")).toBe(false);
    const nodeB = res.nodes.find((n) => n.person.id === "b")!;
    expect(nodeB.hiddenDescendantCount).toBe(2);
  });

  it("handles cyclic corrupted graphs without infinite loop", () => {
    const persons = [
      makePerson("a", "甲", "M", 1),
      makePerson("b", "乙", "M", 2),
    ];
    const families = [
      makeFamily("f1", "a", null),
      makeFamily("f2", "b", null),
    ];
    const links = [makeChild("f1", "b"), makeChild("f2", "a")];

    const res = computeDagLayout(makeGraph(persons, families, links), {
      focalPersonId: "a",
      treeMode: "hourglass",
      ancestorDepth: 4,
      descendantDepth: 4,
      collapsedNodeIds: new Set(),
    });
    expect(res.nodes.length).toBeGreaterThanOrEqual(2);
    assertNoOverlaps(res.nodes);
  });

  it("lays out 1,000+ nodes without overlap in under 500ms", () => {
    const persons: Person[] = [];
    const families: Family[] = [];
    const links: FamilyChild[] = [];

    const root = makePerson("p0", "始", "M", 1);
    persons.push(root);

    let nextId = 1;
    let currentGen: string[] = [root.id];

    // Generate generations totaling > 1,000 persons
    for (let gen = 2; gen <= 8 && persons.length < 1050; gen++) {
      const nextGen: string[] = [];
      for (const parentId of currentGen) {
        if (persons.length >= 1050) break;
        const spouseId = `p${nextId++}`;
        persons.push(makePerson(spouseId, `配${spouseId}`, "F", gen - 1));
        const famId = `f${famIndex(families.length)}`;
        families.push(makeFamily(famId, parentId, spouseId));

        const numChildren = gen <= 5 ? 3 : 2;
        for (let k = 0; k < numChildren && persons.length < 1050; k++) {
          const cid = `p${nextId++}`;
          persons.push(makePerson(cid, `子${cid}`, k % 2 === 0 ? "M" : "F", gen));
          links.push(makeChild(famId, cid, "biological", k + 1));
          nextGen.push(cid);
        }
      }
      currentGen = nextGen;
    }

    expect(persons.length).toBeGreaterThanOrEqual(1000);

    const t0 = performance.now();
    const res = computeDagLayout(makeGraph(persons, families, links), {
      focalPersonId: "p0",
      treeMode: "pagoda",
      ancestorDepth: 2,
      descendantDepth: 8,
      collapsedNodeIds: new Set(),
    });
    const elapsed = performance.now() - t0;

    expect(res.nodes.length).toBe(persons.length);
    expect(elapsed).toBeLessThan(500);
    assertNoOverlaps(res.nodes);
  });

  it("assigns distinct horizontal bus lanes to neighboring overlapping families", () => {
    const persons = [
      makePerson("g1", "祖", "M", 1),
      makePerson("p1", "长", "M", 2),
      makePerson("s1", "配一", "F", 2),
      makePerson("p2", "次", "M", 2),
      makePerson("s2", "配二", "F", 2),
      makePerson("c1", "孙一", "M", 3),
      makePerson("c2", "孙二", "M", 3),
      makePerson("cs", "共嗣", "M", 3),
    ];
    const families = [
      makeFamily("f0", "g1", null),
      makeFamily("f1", "p1", "s1"),
      makeFamily("f2", "p2", "s2"),
    ];
    const links = [
      makeChild("f0", "p1", "biological", 1),
      makeChild("f0", "p2", "biological", 2),
      makeChild("f1", "c1", "biological", 1),
      makeChild("f1", "cs", "biological", 2),
      makeChild("f2", "c2", "biological", 1),
      makeChild("f2", "cs", "heir_in", 2),
    ];

    const res = computeDagLayout(makeGraph(persons, families, links), {
      focalPersonId: "p1",
      treeMode: "hourglass",
      ancestorDepth: 2,
      descendantDepth: 2,
      collapsedNodeIds: new Set(),
    });

    const extractMidY = (familyId: string): number => {
      const famEdges = res.edges.filter(
        (e) => e.familyId === familyId && e.kind === "parent_child"
      );
      expect(famEdges.length).toBeGreaterThan(0);
      const ys = famEdges.map((e) => {
        const m = /Q\s+[-\d.]+\s+([-\d.]+)/.exec(e.path);
        expect(m, `path should have orthogonal bus: ${e.path}`).not.toBeNull();
        return Number(m![1]);
      });
      for (const y of ys) {
        expect(Number.isFinite(y)).toBe(true);
        expect(Math.abs(y - ys[0])).toBeLessThan(0.001);
      }
      return ys[0];
    };

    const midY1 = extractMidY("f1");
    const midY2 = extractMidY("f2");
    expect(Math.abs(midY1 - midY2)).toBeGreaterThanOrEqual(12);

    const nodeById = new Map(res.nodes.map((n) => [n.person.id, n]));
    const union1 = res.unions.find((u) => u.familyId === "f1")!;
    const union2 = res.unions.find((u) => u.familyId === "f2")!;
    const span1Min = Math.min(
      union1.x,
      nodeById.get("c1")!.x,
      nodeById.get("cs")!.x
    );
    const span1Max = Math.max(
      union1.x,
      nodeById.get("c1")!.x,
      nodeById.get("cs")!.x
    );
    const span2Min = Math.min(
      union2.x,
      nodeById.get("c2")!.x,
      nodeById.get("cs")!.x
    );
    const span2Max = Math.max(
      union2.x,
      nodeById.get("c2")!.x,
      nodeById.get("cs")!.x
    );
    expect(span1Min < span2Max + 12 && span2Min < span1Max + 12).toBe(true);

    // 2 lanes fit in default 90px corridor, so row spacing stays LEVEL_HEIGHT.
    expect(
      Math.abs(nodeById.get("c1")!.y - nodeById.get("p1")!.y)
    ).toBeCloseTo(LEVEL_HEIGHT, 5);
  });

  it("offsets dual-parent entry drops and badges so they do not overlap", () => {
    const persons = [
      makePerson("g1", "祖", "M", 1),
      makePerson("p1", "长", "M", 2),
      makePerson("s1", "配一", "F", 2),
      makePerson("p2", "次", "M", 2),
      makePerson("s2", "配二", "F", 2),
      makePerson("c1", "孙一", "M", 3),
      makePerson("cs", "共嗣", "M", 3),
    ];
    const families = [
      makeFamily("f0", "g1", null),
      makeFamily("f1", "p1", "s1"),
      makeFamily("f2", "p2", "s2"),
    ];
    const links = [
      makeChild("f0", "p1", "biological", 1),
      makeChild("f0", "p2", "biological", 2),
      makeChild("f1", "c1", "biological", 1),
      makeChild("f1", "cs", "biological", 2),
      makeChild("f2", "cs", "heir_in", 1),
    ];

    const res = computeDagLayout(makeGraph(persons, families, links), {
      focalPersonId: "p1",
      treeMode: "hourglass",
      ancestorDepth: 2,
      descendantDepth: 2,
      collapsedNodeIds: new Set(),
    });
    const dualEdges = res.edges.filter(
      (e) => e.kind === "parent_child" && e.targetId === "cs"
    );
    expect(dualEdges.length).toBe(2);
    const [a, b] = dualEdges;
    expect(Number.isFinite(a.labelX)).toBe(true);
    expect(Number.isFinite(a.labelY)).toBe(true);
    expect(Number.isFinite(b.labelX)).toBe(true);
    expect(Number.isFinite(b.labelY)).toBe(true);
    const dist = Math.hypot(
      (a.labelX ?? 0) - (b.labelX ?? 0),
      (a.labelY ?? 0) - (b.labelY ?? 0)
    );
    expect(dist).toBeGreaterThanOrEqual(17);
    expect(dualEdges.some((e) => e.label === "嗣")).toBe(true);
  });

  it("suppresses phantom orphan and childless single-partner unions and stubs", () => {
    const persons = [makePerson("a", "甲", "M", 1)];
    const families = [
      makeFamily("fOrphan", null, null),
      makeFamily("fSingle", "a", null),
    ];
    const links = [makeChild("fOrphan", "a", "biological", 1)];

    const res = computeDagLayout(makeGraph(persons, families, links), {
      focalPersonId: "a",
      treeMode: "hourglass",
      ancestorDepth: 2,
      descendantDepth: 2,
      collapsedNodeIds: new Set(),
    });
    expect(res.unions).toHaveLength(0);
    expect(res.edges).toHaveLength(0);
  });

  it("handles manualPositions with adaptive cubic curves and consistent incremental updates", () => {
    const persons = [
      makePerson("p1", "父", "M", 1),
      makePerson("s1", "母", "F", 1),
      makePerson("c1", "子一", "M", 2),
      makePerson("c2", "子二", "F", 2),
    ];
    const families = [makeFamily("f1", "p1", "s1")];
    const links = [
      makeChild("f1", "c1", "biological", 1),
      makeChild("f1", "c2", "heir_in", 2),
    ];
    const graph = makeGraph(persons, families, links);
    const options = {
      focalPersonId: "p1",
      treeMode: "pagoda" as const,
      ancestorDepth: 2,
      descendantDepth: 2,
      collapsedNodeIds: new Set<string>(),
    };
    const base = computeDagLayout(graph, options);
    const baseById = new Map(base.nodes.map((n) => [n.person.id, n]));
    const manualPositions = {
      c1: {
        x: baseById.get("c1")!.x + 120,
        y: baseById.get("c1")!.y - 320,
      },
      s1: {
        x: baseById.get("s1")!.x + 30,
        y: baseById.get("s1")!.y + 260,
      },
    };

    const res = computeDagLayout(graph, { ...options, manualPositions });
    expect(res.autoPositions).toBeDefined();
    for (const node of base.nodes) {
      const auto = res.autoPositions![node.person.id];
      expect(auto.x).toBeCloseTo(node.x, 6);
      expect(auto.y).toBeCloseTo(node.y, 6);
    }
    const byId = new Map(res.nodes.map((n) => [n.person.id, n]));
    expect(byId.get("c1")!.x).toBeCloseTo(manualPositions.c1.x, 6);
    expect(byId.get("c1")!.y).toBeCloseTo(manualPositions.c1.y, 6);
    expect(byId.get("s1")!.x).toBeCloseTo(manualPositions.s1.x, 6);
    expect(byId.get("s1")!.y).toBeCloseTo(manualPositions.s1.y, 6);
    expect(byId.get("p1")!.x).toBeCloseTo(baseById.get("p1")!.x, 6);
    expect(byId.get("p1")!.y).toBeCloseTo(baseById.get("p1")!.y, 6);

    const spouseEdge = res.edges.find((e) => e.id === "spouse:f1")!;
    expect(spouseEdge.path).toContain(" C ");
    expect(spouseEdge.path).not.toContain("NaN");
    for (const cid of ["c1", "c2"]) {
      const edge = res.edges.find((e) => e.id === `pc:f1:${cid}`)!;
      expect(edge.path).toContain(" C ");
      expect(edge.path).not.toContain("NaN");
    }

    const unionF1 = res.unions.find((u) => u.familyId === "f1")!;
    const baseUnion = base.unions.find((u) => u.familyId === "f1")!;
    expect(Number.isFinite(unionF1.x)).toBe(true);
    expect(Number.isFinite(unionF1.y)).toBe(true);
    expect(
      Math.hypot(unionF1.x - baseUnion.x, unionF1.y - baseUnion.y)
    ).toBeGreaterThan(1);

    for (const n of res.nodes) {
      expect(res.bounds.minX).toBeLessThanOrEqual(n.x - CARD_WIDTH / 2);
      expect(res.bounds.maxX).toBeGreaterThanOrEqual(n.x + CARD_WIDTH / 2);
      expect(res.bounds.minY).toBeLessThanOrEqual(n.y - CARD_HEIGHT / 2);
      expect(res.bounds.maxY).toBeGreaterThanOrEqual(n.y + CARD_HEIGHT / 2);
    }
    expect(Number.isFinite(res.bounds.width)).toBe(true);
    expect(Number.isFinite(res.bounds.height)).toBe(true);

    const updater = createIncrementalLayoutUpdater(graph, options);
    for (const node of base.nodes) {
      expect(updater.autoPositions[node.person.id].x).toBeCloseTo(node.x, 6);
      expect(updater.autoPositions[node.person.id].y).toBeCloseTo(node.y, 6);
    }
    const effective = new Map(
      res.nodes.map((n) => [n.person.id, { x: n.x, y: n.y }])
    );
    const manualIds = new Set(Object.keys(manualPositions));
    const affected = updater.getAffectedFamilyIds(manualIds);
    expect(affected).toContain("f1");
    const geom = updater.computeGeometry(affected, effective, manualIds);
    const fullUnion = res.unions.find((u) => u.familyId === "f1");
    const incUnion = geom.unions.find((u) => u.familyId === "f1");
    expect(incUnion).toEqual(fullUnion);
    for (const id of [
      "spouse:f1",
      "pc:f1:c1",
      "pc:f1:c2",
    ]) {
      expect(geom.edges.find((e) => e.id === id)).toEqual(
        res.edges.find((e) => e.id === id)
      );
    }
  });

  it("spawns quick-add cards beside a manually dragged anchor without overlapping", () => {
    interface SpawnCase {
      graph: GenealogyGraph;
      options: {
        focalPersonId: string | null;
        treeMode: "hourglass" | "pagoda";
        ancestorDepth: number;
        descendantDepth: number;
        collapsedNodeIds: Set<string>;
      };
      manualPositions: Record<string, { x: number; y: number }>;
      createdPersonId: string;
      anchorPersonId: string;
      kind: "spouse" | "child" | "parents" | "sibling";
      familyId: string;
    }

    const assertSpawn = (c: SpawnCase) => {
      const family = c.graph.families.find((f) => f.id === c.familyId)!;
      const pos = computeQuickAddSpawnPosition({
        graph: c.graph,
        layoutOptions: c.options,
        manualPositions: c.manualPositions,
        createdPersonId: c.createdPersonId,
        anchorPersonId: c.anchorPersonId,
        kind: c.kind,
        family,
      });
      expect(pos).not.toBeNull();
      expect(Number.isFinite(pos!.x)).toBe(true);
      expect(Number.isFinite(pos!.y)).toBe(true);
      const layout = computeDagLayout(c.graph, {
        ...c.options,
        manualPositions: c.manualPositions,
      });
      for (const n of layout.nodes) {
        if (n.person.id === c.createdPersonId) continue;
        const overlaps =
          Math.abs(n.x - pos!.x) < CARD_WIDTH + 16 &&
          Math.abs(n.y - pos!.y) < CARD_HEIGHT + 16;
        expect(
          overlaps,
          `${c.kind} spawn overlaps ${n.person.id}`
        ).toBe(false);
      }
      return pos!;
    };

    // spouse
    {
      const graph = makeGraph(
        [makePerson("a", "甲", "M"), makePerson("sp", "配", "F")],
        [makeFamily("f", "a", "sp")],
        []
      );
      const options = {
        focalPersonId: "a",
        treeMode: "hourglass" as const,
        ancestorDepth: 0,
        descendantDepth: 1,
        collapsedNodeIds: new Set<string>(),
      };
      const anchorPos = { x: 500, y: 300 };
      const pos = assertSpawn({
        graph,
        options,
        manualPositions: { a: anchorPos },
        createdPersonId: "sp",
        anchorPersonId: "a",
        kind: "spouse",
        familyId: "f",
      });
      expect(pos.x).toBeCloseTo(anchorPos.x + CARD_WIDTH + SPOUSE_GAP, 5);
      expect(pos.y).toBeCloseTo(anchorPos.y, 5);
    }

    // sibling
    {
      const graph = makeGraph(
        [
          makePerson("par", "父", "M"),
          makePerson("a", "甲", "M"),
          makePerson("sib", "弟", "M"),
        ],
        [makeFamily("f", "par", null)],
        [
          makeChild("f", "a", "biological", 1),
          makeChild("f", "sib", "biological", 2),
        ]
      );
      const options = {
        focalPersonId: "a",
        treeMode: "hourglass" as const,
        ancestorDepth: 2,
        descendantDepth: 2,
        collapsedNodeIds: new Set<string>(),
      };
      const anchorPos = { x: 600, y: 400 };
      const pos = assertSpawn({
        graph,
        options,
        manualPositions: { a: anchorPos },
        createdPersonId: "sib",
        anchorPersonId: "a",
        kind: "sibling",
        familyId: "f",
      });
      expect(pos.x).toBeCloseTo(anchorPos.x + CARD_WIDTH + UNIT_GAP, 5);
      expect(pos.y).toBeCloseTo(anchorPos.y, 5);
    }

    // child (beside rightmost visible sibling)
    {
      const graph = makeGraph(
        [
          makePerson("a", "甲", "M"),
          makePerson("s", "配", "F"),
          makePerson("kid1", "子一", "M", 2),
          makePerson("kid2", "子二", "M", 2),
        ],
        [makeFamily("f", "a", "s")],
        [
          makeChild("f", "kid1", "biological", 1),
          makeChild("f", "kid2", "biological", 2),
        ]
      );
      const options = {
        focalPersonId: "a",
        treeMode: "pagoda" as const,
        ancestorDepth: 2,
        descendantDepth: 2,
        collapsedNodeIds: new Set<string>(),
      };
      const manualPositions = { a: { x: 400, y: 200 } };
      assertSpawn({
        graph,
        options,
        manualPositions,
        createdPersonId: "kid2",
        anchorPersonId: "a",
        kind: "child",
        familyId: "f",
      });
    }

    // parents (no other visible parent -> above anchor)
    {
      const graph = makeGraph(
        [makePerson("a", "甲", "M"), makePerson("par", "父", "M")],
        [makeFamily("f", "par", null)],
        [makeChild("f", "a", "biological", 1)]
      );
      const options = {
        focalPersonId: "a",
        treeMode: "hourglass" as const,
        ancestorDepth: 1,
        descendantDepth: 1,
        collapsedNodeIds: new Set<string>(),
      };
      const anchorPos = { x: 600, y: 400 };
      const pos = assertSpawn({
        graph,
        options,
        manualPositions: { a: anchorPos },
        createdPersonId: "par",
        anchorPersonId: "a",
        kind: "parents",
        familyId: "f",
      });
      expect(pos.x).toBeCloseTo(anchorPos.x, 5);
      expect(pos.y).toBeCloseTo(anchorPos.y - LEVEL_HEIGHT, 5);
    }
  });
});

function famIndex(n: number): string {
  return String(n);
}
