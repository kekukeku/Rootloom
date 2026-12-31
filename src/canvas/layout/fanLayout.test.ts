import { describe, expect, it } from "vitest";

import type { Family, FamilyChild, Person } from "../../types/domain";
import type { GenealogyGraph } from "../../types/graph";
import { computeFanLayout } from "./fanLayout";

function p(id: string, givenName: string, gender: Person["gender"]): Person {
  return {
    id,
    surname: "林",
    middleName: null,
    givenName,
    courtesyName: null,
    artName: null,
    gender,
    generationNum: null,
    generationChar: null,
    branchName: null,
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

function makeGraph(): GenealogyGraph {
  const persons = [
    p("me", "绵安", "M"),
    p("dad", "延书", "M"),
    p("mom", "静宜", "F"),
    p("gf", "泽民", "M"),
  ];
  const families: Family[] = [
    {
      id: "f1",
      partner1Id: "dad",
      partner2Id: "mom",
      unionType: "marriage",
      startDate: null,
      endDate: null,
      notes: "",
      updatedAt: 1,
      deletedAt: null,
      deviceId: "test",
    },
    {
      id: "f2",
      partner1Id: "gf",
      partner2Id: null,
      unionType: "marriage",
      startDate: null,
      endDate: null,
      notes: "",
      updatedAt: 1,
      deletedAt: null,
      deviceId: "test",
    },
  ];
  const familyChildren: FamilyChild[] = [
    {
      familyId: "f1",
      childId: "me",
      relationType: "biological",
      birthOrder: 1,
      updatedAt: 1,
      deletedAt: null,
      deviceId: "test",
    },
    {
      familyId: "f2",
      childId: "dad",
      relationType: "biological",
      birthOrder: 1,
      updatedAt: 1,
      deletedAt: null,
      deviceId: "test",
    },
  ];
  return {
    meta: {
      familyName: "林氏",
      hallName: "崇本堂",
      ancestralHome: "苏州",
      generationPoem: "德泽延绵",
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
    suggestedFocalId: "me",
  };
}

describe("computeFanLayout", () => {
  it("resolves paternal/maternal ancestors and marks direct missing placeholders", () => {
    const res = computeFanLayout(makeGraph(), {
      focalPersonId: "me",
      maxGenerations: 5,
      spanDegrees: 240,
      showAllEmptySlots: false,
    });

    expect(res.focalPerson?.id).toBe("me");
    const slot2 = res.sectors.find((s) => s.ahnentafel === 2);
    const slot3 = res.sectors.find((s) => s.ahnentafel === 3);
    const slot4 = res.sectors.find((s) => s.ahnentafel === 4);
    const slot5 = res.sectors.find((s) => s.ahnentafel === 5);

    expect(slot2?.person?.id).toBe("dad");
    expect(slot2?.lineage).toBe("paternal");
    expect(slot3?.person?.id).toBe("mom");
    expect(slot3?.lineage).toBe("maternal");
    expect(slot4?.person?.id).toBe("gf");

    // Grandmother (5) is missing directly from dad -> clickable placeholder
    expect(slot5?.isPlaceholder).toBe(true);
    expect(slot5?.childPersonId).toBe("dad");
    expect(slot5?.expectedGender).toBe("F");

    // No overlapping angles inside the same generation
    for (let gen = 1; gen < 5; gen++) {
      const sameGen = res.sectors
        .filter((s) => s.generation === gen)
        .sort((a, b) => a.startAngle - b.startAngle);
      for (let i = 1; i < sameGen.length; i++) {
        expect(sameGen[i].startAngle).toBeGreaterThanOrEqual(
          sameGen[i - 1].endAngle - 1e-9
        );
      }
    }
  });

  it("renders all empty slots across 6 generations when enabled", () => {
    const res = computeFanLayout(makeGraph(), {
      focalPersonId: "me",
      maxGenerations: 6,
      spanDegrees: 360,
      showAllEmptySlots: true,
    });
    // 2 + 4 + 8 + 16 + 32 = 62 sectors
    expect(res.sectors.length).toBe(62);
  });
});
