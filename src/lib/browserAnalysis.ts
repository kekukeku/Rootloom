import type {
  ChildRelationType,
  FlexDate,
  Gender,
  Person,
} from "../types/domain";
import type { GenealogyGraph } from "../types/graph";
import type {
  KinshipResult,
  KinshipStep,
  SearchPersonResult,
  ValidationIssue,
  ValidationReport,
  ValidationSeverity,
} from "../types/ipc";
import { suggestGenerationChar } from "./generation";
import { fullName } from "./dateFormat";

const SEARCH_FIELDS: Array<keyof Person> = [
  "courtesyName",
  "artName",
  "generationChar",
  "branchName",
  "birthPlace",
  "burialPlace",
  "foreignName1",
  "foreignName2",
  "alias",
  "currentResidence",
  "occupation",
  "organization",
  "jobTitle",
  "highestEducation",
  "almaMater",
  "phone1",
  "phone2",
  "email1",
  "email2",
  "imAccount1",
  "imAccount2",
  "imAccount3",
  "socialUrl1",
  "socialUrl2",
  "bloodType",
  "religion",
  "notes",
  "bioMarkdown",
];

export function searchGraphPersons(
  graph: GenealogyGraph,
  query: string,
  limit = 24
): SearchPersonResult[] {
  const lim = Math.max(1, Math.min(100, limit));
  const active = graph.persons.filter((p) => p.deletedAt === null);
  const trimmed = query.trim();
  if (!trimmed) {
    return [...active]
      .sort(
        (a, b) =>
          (a.generationNum ?? 9999) - (b.generationNum ?? 9999) ||
          a.id.localeCompare(b.id)
      )
      .slice(0, lim)
      .map((p) => ({ person: p, snippet: null }));
  }
  const needle = trimmed.toLowerCase();
  const matches: SearchPersonResult[] = [];
  for (const p of active) {
    const haystack = [
      fullName(p),
      p.middleName ?? "",
      ...SEARCH_FIELDS.map((key) => String(p[key] ?? "")),
    ]
      .join("\n")
      .toLowerCase();
    const idx = haystack.indexOf(needle);
    if (idx < 0) continue;
    const flat = haystack.replace(/\s+/g, " ");
    const at = flat.indexOf(needle);
    const snippet =
      at >= 0
        ? `${at > 24 ? "…" : ""}${flat.slice(Math.max(0, at - 24), at + needle.length + 36)}`
        : null;
    matches.push({ person: p, snippet });
    if (matches.length >= lim) break;
  }
  return matches;
}

// --- Kinship (port of src-tauri/src/analysis/kinship.rs) ---

interface KinEdge {
  to: string;
  code: string;
  label: string;
  genDelta: number;
  isNonBiological: boolean;
}

function parentCode(gender: Gender): [string, string] {
  if (gender === "M") return ["F", "父亲"];
  if (gender === "F") return ["M", "母亲"];
  return ["P", "双亲"];
}
function childCode(gender: Gender): [string, string] {
  if (gender === "M") return ["S", "儿子"];
  if (gender === "F") return ["D", "女儿"];
  return ["C", "子女"];
}
function spouseCode(gender: Gender): [string, string] {
  if (gender === "M") return ["H", "丈夫"];
  if (gender === "F") return ["W", "妻子"];
  return ["Sp", "配偶"];
}
function yearOf(d: FlexDate | null): number | null {
  return d?.year ?? null;
}
function elderFirst(a: Person, aOrder: number, b: Person, bOrder: number): boolean | null {
  if (aOrder !== bOrder) return aOrder < bOrder;
  const ay = yearOf(a.birthDate);
  const by = yearOf(b.birthDate);
  if (ay !== null && by !== null && ay !== by) return ay < by;
  return null;
}

function buildAdjacency(graph: GenealogyGraph): Map<string, KinEdge[]> {
  const persons = new Map<string, Person>(
    graph.persons.filter((p) => p.deletedAt === null).map((p) => [p.id, p])
  );
  const adj = new Map<string, KinEdge[]>();
  for (const id of persons.keys()) adj.set(id, []);
  const push = (from: string, edge: KinEdge) => adj.get(from)?.push(edge);
  const families = new Map(
    graph.families.filter((f) => f.deletedAt === null).map((f) => [f.id, f])
  );

  for (const fam of families.values()) {
    if (!fam.partner1Id || !fam.partner2Id || fam.partner1Id === fam.partner2Id) continue;
    const p1 = persons.get(fam.partner1Id);
    const p2 = persons.get(fam.partner2Id);
    if (!p1 || !p2) continue;
    const [c12, l12] = spouseCode(p2.gender);
    const [c21, l21] = spouseCode(p1.gender);
    push(p1.id, { to: p2.id, code: c12, label: l12, genDelta: 0, isNonBiological: false });
    push(p2.id, { to: p1.id, code: c21, label: l21, genDelta: 0, isNonBiological: false });
  }

  const famChildren = new Map<string, Array<{ child: Person; order: number; nonBio: boolean }>>();
  for (const fc of graph.familyChildren) {
    if (fc.deletedAt !== null) continue;
    const fam = families.get(fc.familyId);
    const child = persons.get(fc.childId);
    if (!fam || !child) continue;
    const nonBio = fc.relationType !== "biological";
    const list = famChildren.get(fc.familyId) ?? [];
    list.push({ child, order: fc.birthOrder, nonBio });
    famChildren.set(fc.familyId, list);
    for (const pid of [fam.partner1Id, fam.partner2Id]) {
      const parent = pid ? persons.get(pid) : undefined;
      if (!parent) continue;
      const [pc, pl] = parentCode(parent.gender);
      const [cc, cl] = childCode(child.gender);
      push(child.id, {
        to: parent.id,
        code: pc,
        label: pl,
        genDelta: 1,
        isNonBiological: nonBio,
      });
      push(parent.id, {
        to: child.id,
        code: cc,
        label: cl,
        genDelta: -1,
        isNonBiological: nonBio,
      });
    }
  }

  for (const children of famChildren.values()) {
    for (let i = 0; i < children.length; i++) {
      for (let j = i + 1; j < children.length; j++) {
        const a = children[i];
        const b = children[j];
        if (a.child.id === b.child.id) continue;
        const nonBio = a.nonBio || b.nonBio;
        const aOlder = elderFirst(a.child, a.order, b.child, b.order);
        const sib = (other: Person, older: boolean | null): [string, string] => {
          if (other.gender === "M") {
            if (older === false) return ["Bo", "兄长"];
            if (older === true) return ["By", "弟弟"];
            return ["By", "兄弟"];
          }
          if (other.gender === "F") {
            if (older === false) return ["Zo", "姐姐"];
            if (older === true) return ["Zy", "妹妹"];
            return ["Zy", "姐妹"];
          }
          return ["Sib", "同辈"];
        };
        const [abCode, abLabel] = sib(b.child, aOlder);
        const [baCode, baLabel] = sib(a.child, aOlder === null ? null : !aOlder);
        push(a.child.id, { to: b.child.id, code: abCode, label: abLabel, genDelta: 0, isNonBiological: nonBio });
        push(b.child.id, { to: a.child.id, code: baCode, label: baLabel, genDelta: 0, isNonBiological: nonBio });
      }
    }
  }

  for (const edges of adj.values()) {
    edges.sort(
      (a, b) =>
        Number(a.isNonBiological) - Number(b.isNonBiological) ||
        Number(a.genDelta === 0 && a.code === "Sib") -
          Number(b.genDelta === 0 && b.code === "Sib")
    );
  }
  return adj;
}

function bfsPath(
  adj: Map<string, KinEdge[]>,
  start: string,
  goal: string
): Array<{ from: string; edge: KinEdge }> | null {
  const visited = new Set<string>([start]);
  const parent = new Map<string, { from: string; edge: KinEdge }>();
  const queue: string[] = [start];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === goal) break;
    for (const edge of adj.get(cur) ?? []) {
      if (visited.has(edge.to)) continue;
      visited.add(edge.to);
      parent.set(edge.to, { from: cur, edge });
      queue.push(edge.to);
    }
  }
  if (!visited.has(goal)) return null;
  const path: Array<{ from: string; edge: KinEdge }> = [];
  let node = goal;
  while (node !== start) {
    const entry = parent.get(node);
    if (!entry) return null;
    path.push(entry);
    node = entry.from;
  }
  return path.reverse();
}

const TITLES: Record<string, string> = {
  F: "父亲", M: "母亲", P: "双亲", S: "儿子", D: "女儿", C: "子女",
  H: "丈夫", W: "妻子", Sp: "配偶", Bo: "兄长", By: "弟弟",
  Zo: "姐姐", Zy: "妹妹", Sib: "同辈",
  "F,F": "祖父", "F,M": "祖母", "M,F": "外祖父", "M,M": "外祖母",
  "S,S": "孙子", "S,D": "孙女", "D,S": "外孙", "D,D": "外孙女",
  "F,Bo": "伯父", "F,By": "叔父", "F,Zo": "姑母", "F,Zy": "姑母",
  "M,Bo": "舅父", "M,By": "舅父", "M,Zo": "姨母", "M,Zy": "姨母",
  "Bo,S": "侄子", "By,S": "侄子", "Bo,D": "侄女", "By,D": "侄女",
  "Zo,S": "外甥", "Zy,S": "外甥", "Zo,D": "外甥女", "Zy,D": "外甥女",
  "S,W": "儿媳", "D,H": "女婿", "Bo,W": "嫂子", "By,W": "弟媳",
  "Zo,H": "姐夫", "Zy,H": "妹夫", "W,F": "岳父", "W,M": "岳母",
  "H,F": "公公", "H,M": "婆婆", "H,Bo": "大伯子", "H,By": "小叔子",
  "H,Zo": "大姑子", "H,Zy": "小姑子", "W,Bo": "大舅子", "W,By": "小舅子",
  "W,Zo": "大姨子", "W,Zy": "小姨子", "F,W": "继母", "M,H": "继父",
  "F,F,F": "曾祖父", "F,F,M": "曾祖母",
  "F,M,F": "外曾祖父", "M,F,F": "外曾祖父", "M,M,F": "外曾祖父",
  "F,M,M": "外曾祖母", "M,F,M": "外曾祖母", "M,M,M": "外曾祖母",
  "S,S,S": "曾孙", "S,S,D": "曾孙女",
  "S,D,S": "外曾孙", "D,S,S": "外曾孙", "D,D,S": "外曾孙",
  "S,D,D": "外曾孙女", "D,S,D": "外曾孙女", "D,D,D": "外曾孙女",
  "F,Bo,S": "堂兄弟", "F,By,S": "堂兄弟", "F,Bo,D": "堂姐妹", "F,By,D": "堂姐妹",
  "F,Zo,S": "姑表兄弟", "F,Zy,S": "姑表兄弟", "F,Zo,D": "姑表姐妹", "F,Zy,D": "姑表姐妹",
  "M,Bo,S": "舅表兄弟", "M,By,S": "舅表兄弟", "M,Bo,D": "舅表姐妹", "M,By,D": "舅表姐妹",
  "M,Zo,S": "姨表兄弟", "M,Zy,S": "姨表兄弟", "M,Zo,D": "姨表姐妹", "M,Zy,D": "姨表姐妹",
  "F,Bo,W": "伯母", "F,By,W": "婶母", "F,Zo,H": "姑父", "F,Zy,H": "姑父",
  "M,Bo,W": "舅母", "M,By,W": "舅母", "M,Zo,H": "姨父", "M,Zy,H": "姨父",
  "F,F,Bo": "伯祖父", "F,F,By": "叔祖父", "F,F,Zo": "姑祖母", "F,F,Zy": "姑祖母",
  "F,M,Bo": "舅祖父", "F,M,By": "舅祖父", "M,F,Bo": "舅祖父", "M,F,By": "舅祖父",
  "M,M,Bo": "舅祖父", "M,M,By": "舅祖父",
  "F,M,Zo": "姨祖母", "F,M,Zy": "姨祖母", "M,F,Zo": "姨祖母", "M,F,Zy": "姨祖母",
  "M,M,Zo": "姨祖母", "M,M,Zy": "姨祖母",
  "Bo,S,S": "侄孙", "By,S,S": "侄孙", "Bo,S,D": "侄孙女", "By,S,D": "侄孙女",
  "Bo,S,W": "侄媳", "By,S,W": "侄媳", "Bo,D,H": "侄婿", "By,D,H": "侄婿",
  "S,S,W": "孙媳", "S,D,H": "孙女婿", "F,F,W": "继祖母",
  "F,Bo,H": "姑父", "F,By,H": "姑父", "F,Zo,W": "姑母", "F,Zy,W": "姑母",
  "F,F,F,F": "高祖父", "F,F,F,M": "高祖母",
  "F,F,M,F": "外高祖父", "F,M,F,F": "外高祖父", "M,F,F,F": "外高祖父", "M,M,F,F": "外高祖父",
  "F,F,M,M": "外高祖母", "F,M,F,M": "外高祖母", "M,F,F,M": "外高祖母", "M,M,F,M": "外高祖母",
  "S,S,S,S": "玄孙", "S,S,S,D": "玄孙女",
  "F,F,Bo,S": "堂伯/堂叔", "F,F,By,S": "堂伯/堂叔",
  "F,F,Bo,D": "堂姑", "F,F,By,D": "堂姑",
  "F,F,Zo,S": "姑表叔/伯", "F,F,Zy,S": "姑表叔/伯",
  "F,F,Zo,D": "姑表姑", "F,F,Zy,D": "姑表姑",
  "F,M,Bo,S": "表伯/表叔", "F,M,By,S": "表伯/表叔", "F,M,Zo,S": "表伯/表叔", "F,M,Zy,S": "表伯/表叔",
  "M,F,Bo,S": "表舅", "M,F,By,S": "表舅", "M,F,Zo,S": "表舅", "M,F,Zy,S": "表舅",
  "F,Bo,S,S": "堂侄", "F,By,S,S": "堂侄", "F,Bo,S,D": "堂侄女", "F,By,S,D": "堂侄女",
  "F,Zo,S,S": "表侄", "F,Zy,S,S": "表侄", "F,Zo,S,D": "表侄女", "F,Zy,S,D": "表侄女",
  "F,Bo,S,W": "堂嫂/堂弟媳", "F,By,S,W": "堂嫂/堂弟媳",
  "F,Bo,D,H": "堂姐夫/堂妹夫", "F,By,D,H": "堂姐夫/堂妹夫",
  "F,F,Bo,W": "伯祖母", "F,F,By,W": "叔祖母",
  "F,F,Zo,H": "姑祖父", "F,F,Zy,H": "姑祖父",
  "F,F,Bo,S,S": "再从兄弟", "F,F,By,S,S": "再从兄弟",
  "F,F,Bo,S,D": "再从姐妹", "F,F,By,S,D": "再从姐妹",
};

function refineAgeTitle(base: string, from: Person, to: Person): string {
  const fy = yearOf(from.birthDate);
  const ty = yearOf(to.birthDate);
  const toOlder = fy !== null && ty !== null && fy !== ty ? ty < fy : null;
  const map: Record<string, [string, string]> = {
    堂兄弟: ["堂兄", "堂弟"], 堂姐妹: ["堂姐", "堂妹"],
    姑表兄弟: ["姑表兄", "姑表弟"], 姑表姐妹: ["姑表姐", "姑表妹"],
    舅表兄弟: ["表兄", "表弟"], 舅表姐妹: ["表姐", "表妹"],
    姨表兄弟: ["表兄", "表弟"], 姨表姐妹: ["表姐", "表妹"],
    "堂伯/堂叔": ["堂伯", "堂叔"], "姑表叔/伯": ["姑表伯", "姑表叔"],
  };
  if (toOlder === null || !map[base]) return base;
  return map[base][toOlder ? 0 : 1];
}

function resolveTitle(
  steps: Array<{ from: string; edge: KinEdge }>,
  from: Person,
  to: Person
): [string, boolean] {
  if (steps.length === 0) return ["本人", false];
  const hasNonBio = steps.some((s) => s.edge.isNonBiological);
  const raw = steps.map((s) => s.edge.code);
  const exactKey = raw.join(",");
  let resolved: string;
  if (TITLES[exactKey]) {
    resolved = refineAgeTitle(TITLES[exactKey], from, to);
  } else {
    const norm = raw.map((c) => (c === "P" ? "F" : c === "C" ? "S" : c === "Sp" ? "H" : c)).join(",");
    if (TITLES[norm]) {
      resolved = refineAgeTitle(TITLES[norm], from, to);
    } else if (steps.length >= 3) {
      const split = steps.length - 2;
      const prefix = TITLES[raw.slice(0, split).join(",")];
      const tail = TITLES[raw.slice(split).join(",")];
      if (prefix && tail) resolved = `${prefix}的${tail}`;
      else {
        const labels = steps.map((s) => s.edge.label);
        resolved = labels.length <= 4 ? labels.join("的") : `宗亲（相隔 ${steps.length} 步）`;
      }
    } else {
      resolved = steps.map((s) => s.edge.label).join("的");
    }
  }
  return [hasNonBio ? `${resolved}（嗣亲/收养）` : resolved, hasNonBio];
}

export function computeKinshipForGraph(
  graph: GenealogyGraph,
  fromId: string,
  toId: string
): KinshipResult {
  const persons = new Map(
    graph.persons.filter((p) => p.deletedAt === null).map((p) => [p.id, p])
  );
  const fromPerson = persons.get(fromId);
  const toPerson = persons.get(toId);
  if (!fromPerson) throw { code: "NOT_FOUND", message: `未找到起点人物: ${fromId}` };
  if (!toPerson) throw { code: "NOT_FOUND", message: `未找到终点人物: ${toId}` };
  const fromName = fullName(fromPerson);
  const toName = fullName(toPerson);
  if (fromId === toId) {
    return {
      connected: true, fromPersonId: fromId, toPersonId: toId, fromName, toName,
      titleFromTo: "本人", titleToFrom: "本人", generationDiff: 0, distance: 0,
      summary: `${fromName} 即为本人`, path: [],
    };
  }
  const adj = buildAdjacency(graph);
  const forward = bfsPath(adj, fromId, toId);
  if (!forward) {
    return {
      connected: false, fromPersonId: fromId, toPersonId: toId, fromName, toName,
      titleFromTo: "暂无直接亲属路径", titleToFrom: "暂无直接亲属路径",
      generationDiff: 0, distance: 0,
      summary: `${fromName} 与 ${toName} 之间暂无连通的家庭关系路径`, path: [],
    };
  }
  const reverse = bfsPath(adj, toId, fromId) ?? [];
  const [titleFromTo, hasNonBio] = resolveTitle(forward, fromPerson, toPerson);
  const [titleToFrom] = resolveTitle(reverse, toPerson, fromPerson);
  const generationDiff = forward.reduce((sum, s) => sum + s.edge.genDelta, 0);
  const path: KinshipStep[] = forward.map((s) => ({
    fromPersonId: s.from,
    toPersonId: s.edge.to,
    toPersonName: fullName(persons.get(s.edge.to)!),
    relationCode: s.edge.code,
    relationLabel: s.edge.label,
    isNonBiological: s.edge.isNonBiological,
  }));
  const genText =
    generationDiff === 0
      ? "同辈"
      : generationDiff > 0
        ? `长 ${generationDiff} 辈`
        : `晚 ${-generationDiff} 辈`;
  const bioNote = hasNonBio ? "（途径过继/收养关系）" : "";
  return {
    connected: true, fromPersonId: fromId, toPersonId: toId, fromName, toName,
    titleFromTo, titleToFrom, generationDiff, distance: forward.length,
    summary: `${fromName} 称呼 ${toName} 为「${titleFromTo}」，${toName} 称呼 ${fromName} 为「${titleToFrom}」，${genText}，相隔 ${forward.length} 步${bioNote}`,
    path,
  };
}

// --- Validator (port of src-tauri/src/analysis/validator.rs) ---

function dateTuple(d: FlexDate): [number, number, number] | null {
  if (d.year === null) return null;
  return [d.year, d.month ?? 1, d.day ?? 1];
}
function compareTuple(a: [number, number, number], b: [number, number, number]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}
function dateBrief(d: FlexDate): string {
  if (d.year !== null) {
    if (d.month !== null && d.day !== null) {
      return `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
    }
    return `${d.year}年`;
  }
  return d.rawText ?? "未知日期";
}

export function validateGraph(graph: GenealogyGraph): ValidationReport {
  const issues: ValidationIssue[] = [];
  const currentYear = new Date().getFullYear();
  let seq = 0;
  const push = (
    severity: ValidationSeverity,
    code: string,
    title: string,
    message: string,
    personIds: string[],
    familyId: string | null
  ) => {
    seq += 1;
    issues.push({
      id: `val-${code}-${seq}`, severity, code, title, message, personIds, familyId,
    });
  };

  const persons = new Map(
    graph.persons.filter((p) => p.deletedAt === null).map((p) => [p.id, p])
  );

  for (const person of persons.values()) {
    const name = fullName(person);
    const by = person.birthDate?.year ?? null;
    const dy = person.deathDate?.year ?? null;
    if (person.birthDate && person.deathDate) {
      const bt = dateTuple(person.birthDate);
      const dt = dateTuple(person.deathDate);
      if (bt && dt && compareTuple(bt, dt) > 0) {
        push("error", "BIRTH_AFTER_DEATH", `${name} 出生晚于卒年`,
          `记录显示出生日期（${dateBrief(person.birthDate)}）晚于去世日期（${dateBrief(person.deathDate)}），请核对史料。`,
          [person.id], null);
      }
    }
    if (person.isLiving && person.deathDate) {
      push("warning", "LIVING_WITH_DEATH_DATE", `${name} 标记为在世但填有卒年`,
        "人物状态仍为「在世」，但已填写去世日期，请确认是否改为已故。", [person.id], null);
    }
    if (by !== null && dy !== null) {
      const age = dy - by;
      if (age > 125) {
        push("warning", "UNREALISTIC_LIFESPAN", `${name} 享年异常（${age} 岁）`,
          `出生年 ${by} 与卒年 ${dy} 相差 ${age} 年，建议复核年份。`, [person.id], null);
      }
    } else if (person.isLiving && by !== null) {
      const age = currentYear - by;
      if (age > 120) {
        push("warning", "UNREALISTIC_LIFESPAN", `${name} 在世年龄异常（${age} 岁）`,
          `出生于 ${by} 年且仍标记为在世，距今已 ${age} 年，建议补充卒年或核对生年。`,
          [person.id], null);
      }
    }
    if (graph.meta.generationPoem.trim() && person.generationNum !== null && person.generationChar?.trim()) {
      const expected = suggestGenerationChar(
        graph.meta.generationPoem,
        graph.meta.generationOffset,
        person.generationNum
      );
      if (expected && person.generationChar.trim() !== expected) {
        push("warning", "GENERATION_POEM_MISMATCH", `${name} 字辈与世代数不匹配`,
          `第 ${person.generationNum} 世按字辈诗应为「${expected}」，当前记录为「${person.generationChar}」。`,
          [person.id], null);
      }
    }
  }

  const childrenByFamily = new Map<string, typeof graph.familyChildren>();
  for (const fc of graph.familyChildren) {
    if (fc.deletedAt !== null) continue;
    const list = childrenByFamily.get(fc.familyId) ?? [];
    list.push(fc);
    childrenByFamily.set(fc.familyId, list);
  }
  const pca = new Map<string, string[]>();
  for (const fam of graph.families) {
    if (fam.deletedAt !== null) continue;
    const famChildren = childrenByFamily.get(fam.id) ?? [];
    if (!fam.partner1Id && !fam.partner2Id && famChildren.length === 0) {
      push("info", "EMPTY_FAMILY_UNIT", "存在空的家庭单元",
        `家庭单元 ${fam.id} 既无配偶也无关联子女。`, [], fam.id);
      continue;
    }
    const partners = [fam.partner1Id, fam.partner2Id]
      .map((id) => (id ? persons.get(id) : undefined))
      .filter((p): p is Person => Boolean(p));
    for (const fc of famChildren) {
      const child = persons.get(fc.childId);
      if (!child) continue;
      const cb = child.birthDate?.year ?? null;
      const isBio = fc.relationType === ("biological" as ChildRelationType);
      for (const parent of partners) {
        const list = pca.get(parent.id) ?? [];
        list.push(child.id);
        pca.set(parent.id, list);
        const pb = parent.birthDate?.year ?? null;
        const pd = parent.deathDate?.year ?? null;
        if (pb !== null && cb !== null) {
          if (pb >= cb) {
            push("error", "PARENT_YOUNGER_THAN_CHILD",
              `${fullName(child)} 早于或同年生于父母 ${fullName(parent)}`,
              `父母 ${fullName(parent)}（${pb} 年生）晚于或同年于子女 ${fullName(child)}（${cb} 年生）。`,
              [parent.id, child.id], fam.id);
          } else if (isBio) {
            const age = cb - pb;
            if (parent.gender === "F" && (age < 13 || age > 55)) {
              push("warning", "MOTHER_OR_FATHER_AGE_ANOMALY",
                `母亲 ${fullName(parent)} 生育年龄异常（${age} 岁）`,
                `${fullName(parent)} 生于 ${pb} 年，生育 ${fullName(child)}（${cb} 年）时年仅/已 ${age} 岁，请核实出生年份或亲缘类型。`,
                [parent.id, child.id], fam.id);
            } else if (parent.gender === "M" && (age < 13 || age > 80)) {
              push("warning", "MOTHER_OR_FATHER_AGE_ANOMALY",
                `父亲 ${fullName(parent)} 生育年龄异常（${age} 岁）`,
                `${fullName(parent)} 生于 ${pb} 年，${fullName(child)}（${cb} 年）出生时为 ${age} 岁，请核实记录。`,
                [parent.id, child.id], fam.id);
            }
          }
        }
        if (isBio && pd !== null && cb !== null) {
          const invalid = parent.gender === "F" ? pd < cb : pd + 1 < cb;
          if (invalid) {
            push("error", "PARENT_YOUNGER_THAN_CHILD",
              `${fullName(parent)} 去世早于亲生子女 ${fullName(child)} 出生`,
              `${fullName(parent)} 卒于 ${pd} 年，早于亲生子女 ${fullName(child)} 出生年（${cb} 年）。`,
              [parent.id, child.id], fam.id);
          }
        }
        if (parent.generationNum !== null && child.generationNum !== null &&
            child.generationNum !== parent.generationNum + 1) {
          push("warning", "GENERATION_GAP_ANOMALY",
            `${fullName(parent)} 与 ${fullName(child)} 世代差异常`,
            `父母 ${fullName(parent)} 为第 ${parent.generationNum} 世，子女 ${fullName(child)} 为第 ${child.generationNum} 世（预期相差 1 世）。`,
            [parent.id, child.id], fam.id);
        }
      }
    }
  }

  const color = new Map<string, number>();
  const stack: string[] = [];
  const reported = new Set<string>();
  const cycles: Array<{ ids: string[]; names: string }> = [];
  const dfs = (node: string) => {
    color.set(node, 1);
    stack.push(node);
    for (const next of pca.get(node) ?? []) {
      const c = color.get(next) ?? 0;
      if (c === 0) dfs(next);
      else if (c === 1) {
        const pos = stack.indexOf(next);
        if (pos >= 0) {
          const cycleIds = stack.slice(pos);
          const sig = [...cycleIds].sort().join("|");
          if (!reported.has(sig)) {
            reported.add(sig);
            const names = cycleIds
              .map((id) => (persons.get(id) ? fullName(persons.get(id)!) : ""))
              .filter(Boolean)
              .join(" → ");
            cycles.push({ ids: [...cycleIds], names });
          }
        }
      }
    }
    stack.pop();
    color.set(node, 2);
  };
  for (const id of [...persons.keys()].sort()) {
    if ((color.get(id) ?? 0) === 0) dfs(id);
  }
  for (const cycle of cycles) {
    push("error", "ANCESTRY_CYCLE", "检测到循环血缘关系",
      `以下人物形成祖先-后代闭环：${cycle.names}。`, cycle.ids, null);
  }

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;
  const infoCount = issues.filter((i) => i.severity === "info").length;
  return {
    totalIssues: issues.length,
    errorCount,
    warningCount,
    infoCount,
    issues,
  };
}
