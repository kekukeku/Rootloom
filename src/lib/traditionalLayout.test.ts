import { describe, expect, it } from "vitest";

import type { Family, FamilyChild, Person } from "../types/domain";
import type { GenealogyGraph } from "../types/graph";
import {
  buildLineageTree,
  buildOuyangPages,
  findDefaultRootId,
} from "./traditionalLayout";

function mkPerson(id: string, givenName: string, gen: number): Person {
  return {
    id,
    surname: "林",
    middleName: null,
    givenName,
    courtesyName: null,
    artName: null,
    gender: "M",
    generationNum: gen,
    generationChar: null,
    branchName: "长房",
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

describe("traditionalLayout", () => {
  it("splits 6-generation tree into 2 overlapping Ouyang 5-generation pages", () => {
    const persons = [1, 2, 3, 4, 5, 6].map((g) => mkPerson(`p${g}`, `世${g}`, g));
    const families: Family[] = [1, 2, 3, 4, 5].map((g) => ({
      id: `f${g}`,
      partner1Id: `p${g}`,
      partner2Id: null,
      unionType: "marriage",
      startDate: null,
      endDate: null,
      notes: "",
      updatedAt: 1,
      deletedAt: null,
      deviceId: "test",
    }));
    const links: FamilyChild[] = [1, 2, 3, 4, 5].map((g) => ({
      familyId: `f${g}`,
      childId: `p${g + 1}`,
      relationType: "biological",
      birthOrder: 1,
      updatedAt: 1,
      deletedAt: null,
      deviceId: "test",
    }));
    const graph: GenealogyGraph = {
      meta: {
        familyName: "林氏",
        hallName: "崇本堂",
        ancestralHome: "苏州",
        generationPoem: "",
        generationOffset: 1,
        notes: "",
        updatedAt: 1,
        deviceId: "test",
      },
      persons,
      families,
      familyChildren: links,
      events: [],
      mediaAssets: [],
      suggestedFocalId: "p4",
    };

    const rootId = findDefaultRootId(graph, "p4");
    expect(rootId).toBe("p1");

    const tree = buildLineageTree(graph, rootId);
    expect(tree).not.toBeNull();

    const pages = buildOuyangPages(tree!);
    expect(pages.length).toBe(2);
    expect(pages[0].startGeneration).toBe(1);
    expect(pages[0].endGeneration).toBe(5);
    expect(pages[1].startGeneration).toBe(5);
    expect(pages[1].endGeneration).toBe(9);

    // 5th generation repeats as column 0 on page 2 with continuedFromPrev
    const carryCell = pages[1].cells.find((c) => c.node.person.id === "p5");
    expect(carryCell?.colIndex).toBe(0);
    expect(carryCell?.continuedFromPrev).toBe(true);
  });
});
