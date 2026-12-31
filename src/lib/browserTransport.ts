import type {
  ChildRelationType,
  Family,
  FamilyChild,
  FlexDate,
  Gender,
  GenealogyMeta,
  LifeEvent,
  MediaAsset,
  Person,
  UnionType,
} from "../types/domain";
import type { GenealogyGraph } from "../types/graph";
import type {
  BackupSummary,
  CreateEventInput,
  CreateFamilyInput,
  CreatePersonInput,
  LinkChildInput,
  QuickRelationInput,
  QuickRelationResult,
  UpdateEventInput,
  UpdateFamilyInput,
  UpdateMetaInput,
  UpdatePersonInput,
} from "../types/ipc";
import { suggestGenerationChar } from "./generation";
import {
  computeKinshipForGraph,
  searchGraphPersons,
  validateGraph,
} from "./browserAnalysis";
import { exportGedcom } from "./gedcomExport";
import { buildSyntheticSeedGraph } from "./syntheticSeed";
import { base64ToBytes, detectImageMime } from "./browserFiles";

class BrowserIpcError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function fail(code: string, message: string): never {
  throw new BrowserIpcError(code, message);
}

async function desktopOnly(..._arguments: unknown[]): Promise<never> {
  return fail("BROWSER_DESKTOP_ONLY", "此功能仅保留于桌面版。");
}

function now(): number {
  return Date.now();
}

function newId(prefix: string): string {
  const uuid =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${uuid}`;
}

function defaultPersonFields(id: string, ts: number): Person {
  return {
    id,
    surname: "",
    middleName: null,
    givenName: "",
    courtesyName: null,
    artName: null,
    gender: "U",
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
    updatedAt: ts,
    deletedAt: null,
    deviceId: "browser-synthetic-demo",
  };
}

function normalizeHashes(hashes: string[] | undefined): string[] {
  const out: string[] = [];
  for (const h of hashes ?? []) {
    if (!out.includes(h)) out.push(h);
  }
  return out;
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mime: string } {
  const match = /^data:([^;,]*);base64,(.*)$/s.exec(dataUrl);
  if (!match) fail("VALIDATION", "无效的图片数据");
  const bytes = base64ToBytes(match[2]);
  const mime = detectImageMime(bytes);
  if (!mime || !ALLOWED_IMAGE_MIMES.has(mime)) {
    fail("VALIDATION", "不支持的图片格式：仅支持 PNG、JPEG、WebP、GIF（不允许 SVG）");
  }
  return { bytes, mime };
}

const ALLOWED_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const AVATAR_MAX = 2 * 1024 * 1024;
const PHOTO_MAX = 5 * 1024 * 1024;

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Insecure-context browser fallback for the synthetic demo only.
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const b of bytes) {
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ b, 0x85ebca6b) >>> 0;
  }
  const seed = `${bytes.length}:${h1.toString(16)}:${h2.toString(16)}`;
  return seed.padEnd(64, "0").slice(0, 64);
}

interface BrowserState {
  graph: GenealogyGraph;
  media: Map<string, string>;
}

export function createBrowserTransport() {
  const state: BrowserState = {
    graph: buildSyntheticSeedGraph(),
    media: new Map(),
  };
  let sequence = 0;
  const nextTs = () => now() + ++sequence;

  const activeGraph = (): GenealogyGraph => ({
    meta: structuredClone(state.graph.meta),
    persons: structuredClone(state.graph.persons.filter((p) => p.deletedAt === null)),
    families: structuredClone(state.graph.families.filter((f) => f.deletedAt === null)),
    familyChildren: structuredClone(
      state.graph.familyChildren.filter((fc) => fc.deletedAt === null)
    ),
    events: structuredClone(state.graph.events.filter((e) => e.deletedAt === null)),
    mediaAssets: structuredClone(state.graph.mediaAssets),
    suggestedFocalId: state.graph.suggestedFocalId,
  });

  const findPerson = (id: string, includeDeleted = false): Person => {
    const p = state.graph.persons.find((x) => x.id === id);
    if (!p || (!includeDeleted && p.deletedAt !== null)) {
      fail("NOT_FOUND", `未找到人物档案: ${id}`);
    }
    return p;
  };
  const findFamily = (id: string): Family => {
    const f = state.graph.families.find((x) => x.id === id && x.deletedAt === null);
    if (!f) fail("NOT_FOUND", `未找到家庭记录: ${id}`);
    return f;
  };
  const nextBirthOrder = (familyId: string): number => {
    const orders = state.graph.familyChildren
      .filter((fc) => fc.familyId === familyId && fc.deletedAt === null)
      .map((fc) => fc.birthOrder);
    return orders.length ? Math.max(...orders) + 1 : 1;
  };
  const selectParentFamily = (personId: string): Family | undefined => {
    const candidates: Array<{ family: Family; biological: boolean }> = [];
    for (const fc of state.graph.familyChildren) {
      if (fc.childId !== personId || fc.deletedAt !== null) continue;
      const family = state.graph.families.find(
        (f) => f.id === fc.familyId && f.deletedAt === null
      );
      if (family) {
        candidates.push({
          family,
          biological: fc.relationType === "biological",
        });
      }
    }
    candidates.sort((a, b) => {
      if (a.biological !== b.biological) return a.biological ? -1 : 1;
      return a.family.updatedAt - b.family.updatedAt;
    });
    return candidates[0]?.family;
  };
  const registerMedia = async (
    dataUrl: string,
    kind: "avatar" | "photo",
    personId: string,
    ts: number
  ): Promise<string> => {
    const { bytes, mime } = dataUrlToBytes(dataUrl);
    if (!ALLOWED_IMAGE_MIMES.has(mime)) {
      fail("VALIDATION", "仅支持 PNG / JPEG / WebP / GIF 图片");
    }
    if (kind === "avatar" && bytes.length > AVATAR_MAX) {
      fail("VALIDATION", "头像图片不能超过 2 MB");
    }
    if (kind === "photo" && bytes.length > PHOTO_MAX) {
      fail("VALIDATION", "单张生活照不能超过 5 MB");
    }
    const sha = await sha256Hex(bytes);
    state.media.set(sha, dataUrl);
    const ext = mime.split("/")[1] === "jpeg" ? "jpg" : mime.split("/")[1];
    const existing = state.graph.mediaAssets.find((m) => m.sha256 === sha);
    if (existing) {
      if (!existing.linkedPersonIds.includes(personId)) existing.linkedPersonIds.push(personId);
      existing.updatedAt = ts;
    } else {
      const asset: MediaAsset = {
        sha256: sha,
        filename: `${kind}-${sha.slice(0, 8)}.${ext}`,
        mimeType: mime,
        sizeBytes: bytes.length,
        caption: null,
        linkedPersonIds: [personId],
        linkedEventIds: [],
        updatedAt: ts,
        deviceId: "browser-synthetic-demo",
      };
      state.graph.mediaAssets.push(asset);
    }
    return sha;
  };

  const createPersonInternal = (
    input: CreatePersonInput | undefined,
    defaults: {
      surname: string;
      givenName: string;
      gender: Gender;
      generationNum: number | null;
      branchName: string | null;
      isLiving: boolean;
    },
    ts: number
  ): Person => {
    const genNum = input?.generationNum ?? defaults.generationNum;
    const genChar =
      (input?.generationChar && input.generationChar.trim()) ||
      suggestGenerationChar(
        state.graph.meta.generationPoem,
        state.graph.meta.generationOffset,
        genNum
      );
    const p: Person = {
      ...defaultPersonFields(newId("person"), ts),
      surname: (input?.surname.trim() || defaults.surname).trim(),
      middleName: input?.middleName ?? null,
      givenName: (input?.givenName.trim() || defaults.givenName).trim(),
      courtesyName: input?.courtesyName ?? null,
      artName: input?.artName ?? null,
      gender: input?.gender && input.gender !== "U" ? input.gender : defaults.gender,
      generationNum: genNum,
      generationChar: genChar,
      branchName: input?.branchName ?? defaults.branchName,
      birthDate: input?.birthDate ?? null,
      deathDate: input?.deathDate ?? null,
      isLiving: input?.isLiving ?? defaults.isLiving,
      birthPlace: input?.birthPlace ?? null,
      burialPlace: input?.burialPlace ?? null,
      avatarAssetHash: input?.avatarAssetHash ?? null,
      lifePhotoHashes: normalizeHashes(input?.lifePhotoHashes),
      foreignName1: input?.foreignName1 ?? null,
      foreignName2: input?.foreignName2 ?? null,
      alias: input?.alias ?? null,
      currentResidence: input?.currentResidence ?? null,
      occupation: input?.occupation ?? null,
      organization: input?.organization ?? null,
      jobTitle: input?.jobTitle ?? null,
      highestEducation: input?.highestEducation ?? null,
      almaMater: input?.almaMater ?? null,
      phone1: input?.phone1 ?? null,
      phone2: input?.phone2 ?? null,
      email1: input?.email1 ?? null,
      email2: input?.email2 ?? null,
      imAccount1: input?.imAccount1 ?? null,
      imAccount2: input?.imAccount2 ?? null,
      imAccount3: input?.imAccount3 ?? null,
      socialUrl1: input?.socialUrl1 ?? null,
      socialUrl2: input?.socialUrl2 ?? null,
      bloodType: input?.bloodType ?? null,
      religion: input?.religion ?? null,
      notes: input?.notes ?? null,
      bioMarkdown: input?.bioMarkdown ?? "",
      customFields: input?.customFields ?? {},
    };
    if (p.lifePhotoHashes.length > 5) {
      fail("VALIDATION", "每位人物最多可保存 5 张生活照");
    }
    state.graph.persons.push(p);
    return p;
  };

  const api = {
    loadGraph: async (): Promise<GenealogyGraph> => activeGraph(),
    getMeta: async (): Promise<GenealogyMeta> => structuredClone(state.graph.meta),
    updateMeta: async (input: UpdateMetaInput): Promise<GenealogyMeta> => {
      const meta = state.graph.meta;
      if (input.familyName !== undefined) meta.familyName = input.familyName;
      if (input.hallName !== undefined) meta.hallName = input.hallName;
      if (input.ancestralHome !== undefined) meta.ancestralHome = input.ancestralHome;
      if (input.generationPoem !== undefined) meta.generationPoem = input.generationPoem;
      if (input.generationOffset !== undefined) meta.generationOffset = input.generationOffset;
      if (input.notes !== undefined) meta.notes = input.notes;
      meta.updatedAt = nextTs();
      return structuredClone(meta);
    },
    resetWithSample: desktopOnly,
    createBlankGenealogy: desktopOnly,

    createPerson: async (input: CreatePersonInput): Promise<Person> => {
      if (!input.surname.trim() || !input.givenName.trim()) {
        fail("VALIDATION", "姓氏和名字不能为空");
      }
      return structuredClone(
        createPersonInternal(
          input,
          {
            surname: input.surname,
            givenName: input.givenName,
            gender: input.gender ?? "U",
            generationNum: input.generationNum ?? null,
            branchName: input.branchName ?? null,
            isLiving: input.isLiving ?? true,
          },
          nextTs()
        )
      );
    },

    updatePerson: async (input: UpdatePersonInput): Promise<Person> => {
      const person = findPerson(input.id);
      const ts = nextTs();
      const textFields = [
        "surname", "givenName", "middleName", "courtesyName", "artName",
        "generationNum", "generationChar", "branchName", "birthDate", "deathDate",
        "birthPlace", "burialPlace", "foreignName1", "foreignName2", "alias",
        "currentResidence", "occupation", "organization", "jobTitle",
        "highestEducation", "almaMater", "phone1", "phone2", "email1", "email2",
        "imAccount1", "imAccount2", "imAccount3", "socialUrl1", "socialUrl2",
        "bloodType", "religion", "notes", "bioMarkdown", "customFields",
      ] as const;
      for (const key of textFields) {
        if (Object.hasOwn(input, key)) {
          const value = input[key] as never;
          if (value === undefined) continue;
          if (key === "surname" || key === "givenName") {
            if (!String(value ?? "").trim()) fail("VALIDATION", "姓氏和名字不能为空");
            (person as unknown as Record<string, unknown>)[key] = String(value).trim();
          } else {
            (person as unknown as Record<string, unknown>)[key] = value;
          }
        }
      }
      const boolOrNullable: Array<keyof UpdatePersonInput> = [
        "gender", "isLiving", "avatarAssetHash", "lifePhotoHashes",
      ];
      for (const key of boolOrNullable) {
        if (Object.hasOwn(input, key) && input[key] !== undefined) {
          (person as unknown as Record<string, unknown>)[key] = input[key];
        }
      }
      if (Object.hasOwn(input, "avatarFileDataUrl") && input.avatarFileDataUrl) {
        person.avatarAssetHash = await registerMedia(
          input.avatarFileDataUrl,
          "avatar",
          person.id,
          ts
        );
      }
      let finalHashes = normalizeHashes(
        input.lifePhotoHashes !== undefined ? input.lifePhotoHashes : person.lifePhotoHashes
      );
      const pendingUrls = input.addedLifePhotoDataUrls ?? [];
      if (input.addedLifePhotoDataUrls !== undefined) {
        // Browser file picker path; data URLs only, never arbitrary paths.
      }
      for (const dataUrl of pendingUrls) {
        const hash = await registerMedia(dataUrl, "photo", person.id, ts);
        if (!finalHashes.includes(hash)) finalHashes.push(hash);
      }
      if (finalHashes.length > 5) fail("VALIDATION", "每位人物最多可保存 5 张生活照");
      if (input.lifePhotoHashes !== undefined || pendingUrls.length > 0) {
        person.lifePhotoHashes = finalHashes;
      }
      person.updatedAt = ts;
      return structuredClone(person);
    },

    softDeletePerson: async (id: string): Promise<void> => {
      const person = findPerson(id);
      const ts = nextTs();
      person.deletedAt = ts;
      person.updatedAt = ts;
      for (const fc of state.graph.familyChildren) {
        if (fc.childId === id && fc.deletedAt === null) {
          fc.deletedAt = ts;
          fc.updatedAt = ts;
        }
      }
      for (const f of state.graph.families) {
        if (f.deletedAt !== null) continue;
        const isPartner = f.partner1Id === id || f.partner2Id === id;
        if (!isPartner) continue;
        f.updatedAt = ts;
        if (f.partner1Id === id) f.partner1Id = null;
        if (f.partner2Id === id) f.partner2Id = null;
      }
    },

    searchPersons: async (query: string, limit = 24) =>
      searchGraphPersons(activeGraph(), query, limit),

    previewAvatarFile: desktopOnly,
    previewImageFile: desktopOnly,
    getMediaDataUrl: async (sha256: string): Promise<string> => {
      const dataUrl = state.media.get(sha256);
      if (!dataUrl) fail("NOT_FOUND", "媒体资源不可用");
      return dataUrl;
    },

    createFamily: async (input: CreateFamilyInput): Promise<Family> => {
      if (input.partner1Id) findPerson(input.partner1Id);
      if (input.partner2Id) findPerson(input.partner2Id);
      const ts = nextTs();
      const family: Family = {
        id: newId("family"),
        partner1Id: input.partner1Id ?? null,
        partner2Id: input.partner2Id ?? null,
        unionType: input.unionType ?? "marriage",
        startDate: input.startDate ?? null,
        endDate: input.endDate ?? null,
        notes: input.notes ?? "",
        updatedAt: ts,
        deletedAt: null,
        deviceId: "browser-synthetic-demo",
      };
      state.graph.families.push(family);
      return structuredClone(family);
    },

    updateFamily: async (input: UpdateFamilyInput): Promise<Family> => {
      const family = findFamily(input.id);
      if (Object.hasOwn(input, "partner1Id")) {
        if (input.partner1Id) findPerson(input.partner1Id);
        family.partner1Id = input.partner1Id ?? null;
      }
      if (Object.hasOwn(input, "partner2Id")) {
        if (input.partner2Id) findPerson(input.partner2Id);
        family.partner2Id = input.partner2Id ?? null;
      }
      if (input.unionType !== undefined) family.unionType = input.unionType;
      if (Object.hasOwn(input, "startDate")) family.startDate = (input.startDate ?? null) as FlexDate | null;
      if (Object.hasOwn(input, "endDate")) family.endDate = (input.endDate ?? null) as FlexDate | null;
      if (input.notes !== undefined) family.notes = input.notes;
      family.updatedAt = nextTs();
      return structuredClone(family);
    },

    addQuickRelation: async (input: QuickRelationInput): Promise<QuickRelationResult> => {
      const anchor = findPerson(input.anchorPersonId);
      const ts = nextTs();
      let created: Person;
      let fam: Family;
      let fc: FamilyChild | null = null;
      const makeFamily = (partner1: string | null, partner2: string | null, union: UnionType, notes = ""): Family => {
        const f: Family = {
          id: newId("family"),
          partner1Id: partner1,
          partner2Id: partner2,
          unionType: union,
          startDate: null,
          endDate: null,
          notes,
          updatedAt: ts,
          deletedAt: null,
          deviceId: "browser-synthetic-demo",
        };
        state.graph.families.push(f);
        return f;
      };
      const addLink = (familyId: string, childId: string, relationType: ChildRelationType, birthOrder: number) => {
        const link: FamilyChild = {
          familyId,
          childId,
          relationType,
          birthOrder,
          updatedAt: ts,
          deletedAt: null,
          deviceId: "browser-synthetic-demo",
        };
        state.graph.familyChildren.push(link);
        return link;
      };

      if (input.kind === "parents") {
        const existing = selectParentFamily(anchor.id);
        const parentGen = anchor.generationNum !== null ? anchor.generationNum - 1 : null;
        if (existing && (!existing.partner1Id || !existing.partner2Id)) {
          const otherId = existing.partner1Id ?? existing.partner2Id;
          const other = otherId ? findPerson(otherId) : null;
          const defaultGender: Gender = other?.gender === "M" ? "F" : "M";
          created = createPersonInternal(
            input.person ?? undefined,
            {
              surname: defaultGender === "M" ? anchor.surname : "",
              givenName: defaultGender === "M" ? "父" : "氏",
              gender: defaultGender,
              generationNum: parentGen,
              branchName: anchor.branchName,
              isLiving: true,
            },
            ts
          );
          if (!existing.partner1Id) existing.partner1Id = created.id;
          else existing.partner2Id = created.id;
          existing.updatedAt = ts;
          fam = existing;
        } else if (existing) {
          created = createPersonInternal(
            input.person ?? undefined,
            {
              surname: anchor.surname,
              givenName: "新亲",
              gender: "U",
              generationNum: parentGen,
              branchName: anchor.branchName,
              isLiving: true,
            },
            ts
          );
          fam = makeFamily(created.id, null, input.unionType ?? "marriage");
          fc = addLink(fam.id, anchor.id, input.childRelationType ?? "adopted", 1);
        } else {
          created = createPersonInternal(
            input.person ?? undefined,
            {
              surname: anchor.surname,
              givenName: "父",
              gender: "M",
              generationNum: parentGen,
              branchName: anchor.branchName,
              isLiving: true,
            },
            ts
          );
          fam = makeFamily(created.id, null, input.unionType ?? "marriage");
          fc = addLink(fam.id, anchor.id, input.childRelationType ?? "biological", 1);
        }
      } else if (input.kind === "spouse") {
        const defaultGender: Gender =
          anchor.gender === "M" ? "F" : anchor.gender === "F" ? "M" : "U";
        created = createPersonInternal(
          input.person ?? undefined,
          {
            surname: "",
            givenName: "配偶",
            gender: defaultGender,
            generationNum: anchor.generationNum,
            branchName: anchor.branchName,
            isLiving: anchor.isLiving,
          },
          ts
        );
        fam = makeFamily(
          anchor.gender === "F" ? created.id : anchor.id,
          anchor.gender === "F" ? anchor.id : created.id,
          input.unionType ?? "marriage"
        );
      } else if (input.kind === "child") {
        fam = input.targetFamilyId
          ? findFamily(input.targetFamilyId)
          : state.graph.families
              .filter(
                (f) =>
                  f.deletedAt === null &&
                  (f.partner1Id === anchor.id || f.partner2Id === anchor.id)
              )
              .sort((a, b) => b.updatedAt - a.updatedAt)[0] ??
            makeFamily(anchor.id, null, "marriage");
        const childGen = anchor.generationNum !== null ? anchor.generationNum + 1 : null;
        const suggested = suggestGenerationChar(
          state.graph.meta.generationPoem,
          state.graph.meta.generationOffset,
          childGen
        );
        created = createPersonInternal(
          input.person ?? undefined,
          {
            surname: anchor.surname,
            givenName: suggested ? `${suggested}新` : "子",
            gender: "U",
            generationNum: childGen,
            branchName: anchor.branchName,
            isLiving: true,
          },
          ts
        );
        fc = addLink(
          fam.id,
          created.id,
          input.childRelationType ?? "biological",
          nextBirthOrder(fam.id)
        );
      } else {
        let parentFamily = selectParentFamily(anchor.id);
        if (!parentFamily) {
          parentFamily = makeFamily(null, null, "marriage", "同辈占位家庭");
          addLink(parentFamily.id, anchor.id, "biological", 1);
        }
        created = createPersonInternal(
          input.person ?? undefined,
          {
            surname: anchor.surname,
            givenName: "同辈",
            gender: "U",
            generationNum: anchor.generationNum,
            branchName: anchor.branchName,
            isLiving: anchor.isLiving,
          },
          ts
        );
        fc = addLink(
          parentFamily.id,
          created.id,
          input.childRelationType ?? "biological",
          nextBirthOrder(parentFamily.id)
        );
        fam = parentFamily;
      }
      return {
        createdPerson: structuredClone(created),
        family: structuredClone(fam),
        familyChild: fc ? structuredClone(fc) : null,
      };
    },

    linkChild: async (input: LinkChildInput): Promise<FamilyChild> => {
      findFamily(input.familyId);
      findPerson(input.childId);
      const existing = state.graph.familyChildren.find(
        (fc) => fc.familyId === input.familyId && fc.childId === input.childId
      );
      const ts = nextTs();
      if (existing) {
        existing.deletedAt = null;
        existing.relationType = input.relationType ?? "biological";
        existing.birthOrder = input.birthOrder ?? existing.birthOrder;
        existing.updatedAt = ts;
        return structuredClone(existing);
      }
      const fc: FamilyChild = {
        familyId: input.familyId,
        childId: input.childId,
        relationType: input.relationType ?? "biological",
        birthOrder: input.birthOrder ?? nextBirthOrder(input.familyId),
        updatedAt: ts,
        deletedAt: null,
        deviceId: "browser-synthetic-demo",
      };
      state.graph.familyChildren.push(fc);
      return structuredClone(fc);
    },

    unlinkChild: async (familyId: string, childId: string): Promise<void> => {
      const ts = nextTs();
      for (const fc of state.graph.familyChildren) {
        if (fc.familyId === familyId && fc.childId === childId && fc.deletedAt === null) {
          fc.deletedAt = ts;
          fc.updatedAt = ts;
        }
      }
    },

    createEvent: async (input: CreateEventInput): Promise<LifeEvent> => {
      if (input.personId) findPerson(input.personId);
      if (input.familyId) findFamily(input.familyId);
      const ev: LifeEvent = {
        id: newId("event"),
        personId: input.personId ?? null,
        familyId: input.familyId ?? null,
        eventType: input.eventType,
        title: input.title,
        eventDate: input.eventDate ?? null,
        place: input.place ?? null,
        description: input.description ?? "",
        sourceCitation: input.sourceCitation ?? null,
        updatedAt: nextTs(),
        deletedAt: null,
        deviceId: "browser-synthetic-demo",
      };
      state.graph.events.push(ev);
      return structuredClone(ev);
    },

    updateEvent: async (input: UpdateEventInput): Promise<LifeEvent> => {
      const ev = state.graph.events.find((x) => x.id === input.id && x.deletedAt === null);
      if (!ev) fail("NOT_FOUND", `大事记不存在: ${input.id}`);
      if (input.eventType !== undefined) ev.eventType = input.eventType;
      if (input.title !== undefined) ev.title = input.title;
      if (Object.hasOwn(input, "eventDate")) ev.eventDate = (input.eventDate ?? null) as FlexDate | null;
      if (Object.hasOwn(input, "place")) ev.place = (input.place ?? null) as string | null;
      if (input.description !== undefined) ev.description = input.description;
      if (Object.hasOwn(input, "sourceCitation")) {
        ev.sourceCitation = (input.sourceCitation ?? null) as string | null;
      }
      ev.updatedAt = nextTs();
      return structuredClone(ev);
    },

    deleteEvent: async (id: string): Promise<void> => {
      const ev = state.graph.events.find((x) => x.id === id && x.deletedAt === null);
      if (!ev) fail("NOT_FOUND", `大事记不存在: ${id}`);
      const ts = nextTs();
      ev.deletedAt = ts;
      ev.updatedAt = ts;
    },

    computeKinship: async (fromId: string, toId: string) =>
      computeKinshipForGraph(activeGraph(), fromId, toId),
    validateGenealogy: async () => validateGraph(activeGraph()),

    exportGedcomText: async (): Promise<string> => exportGedcom(activeGraph()),

    exportSnapshotJson: async (): Promise<string> => {
      const graph = activeGraph();
      graph.mediaAssets = [];
      graph.persons = graph.persons.map((p) => ({
        ...p,
        avatarAssetHash: null,
        lifePhotoHashes: [],
      }));
      return JSON.stringify(
        {
          format: "rootloom-synthetic-snapshot-v1",
          exportedAt: new Date().toISOString(),
          syntheticOnly: true,
          graph,
        },
        null,
        2
      );
    },
    restoreSnapshotJson: async (text: string): Promise<BackupSummary> => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        fail("VALIDATION", "快照文件不是有效的 JSON");
      }
      const obj = parsed as { format?: string; syntheticOnly?: boolean; graph?: GenealogyGraph };
      if (obj.format !== "rootloom-synthetic-snapshot-v1" || !obj.graph) {
        fail("VALIDATION", "不支持的浏览器快照格式；桌面 .rootloom.zip 请使用桌面版恢复");
      }
      const g = obj.graph;
      if (
        !g.meta ||
        !Array.isArray(g.persons) ||
        !Array.isArray(g.families) ||
        !Array.isArray(g.familyChildren) ||
        !Array.isArray(g.events)
      ) {
        fail("VALIDATION", "快照内容不完整");
      }
      if (g.mediaAssets !== undefined && !Array.isArray(g.mediaAssets)) {
        fail("VALIDATION", "快照媒体元数据格式无效");
      }
      const nextGraph: GenealogyGraph = {
        meta: structuredClone(g.meta),
        persons: structuredClone(g.persons).map((p) => ({
          ...p,
          avatarAssetHash: null,
          lifePhotoHashes: [],
        })),
        families: structuredClone(g.families),
        familyChildren: structuredClone(g.familyChildren),
        events: structuredClone(g.events),
        mediaAssets: [],
        suggestedFocalId: g.suggestedFocalId ?? null,
      };
      state.graph = nextGraph;
      state.media.clear();
      return {
        path: "browser-download",
        personCount: state.graph.persons.filter((p) => p.deletedAt === null).length,
        familyCount: state.graph.families.filter((f) => f.deletedAt === null).length,
        eventCount: state.graph.events.filter((e) => e.deletedAt === null).length,
        mediaCount: 0,
        sizeBytes: new TextEncoder().encode(text).length,
      };
    },

    exportGedcomToPath: desktopOnly,
    importGedcomFromPath: desktopOnly,
    exportGdzToPath: desktopOnly,
    importGdzFromPath: desktopOnly,
    exportSnapshotZip: desktopOnly,
    restoreSnapshotZip: desktopOnly,
    writeBinaryFile: desktopOnly,
    getSyncStatus: desktopOnly,
    saveSyncConfig: desktopOnly,
    setSyncSecret: desktopOnly,
    clearSyncSecret: desktopOnly,
    testSyncConnection: desktopOnly,
    runSyncNow: desktopOnly,
    startOauthPkce: desktopOnly,
    startGithubDeviceFlow: desktopOnly,
    pollGithubDeviceFlow: desktopOnly,
  };

  return api;
}

export type BrowserIpc = ReturnType<typeof createBrowserTransport>;

let browserIpcInstance: BrowserIpc | null = null;

export function getBrowserIpc(): BrowserIpc {
  if (!browserIpcInstance) browserIpcInstance = createBrowserTransport();
  return browserIpcInstance;
}

export function isBrowserRuntime(): boolean {
  if (typeof window === "undefined") return false;
  return !("__TAURI_INTERNALS__" in window);
}
