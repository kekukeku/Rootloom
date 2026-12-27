import { describe, expect, it } from "vitest";

import type { Family, FamilyChild, Person } from "../../types/domain";
import type { GenealogyGraph, LayoutNode } from "../../types/graph";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  computeDagLayout,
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
      expect(
        overlapX && overlapY,
        `Overlap detected between ${a.person.id} (${a.x}, ${a.y}) and ${b.person.id} (${b.x}, ${b.y})`
      ).toBe(false);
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
});

function famIndex(n: number): string {
  return String(n);
}
