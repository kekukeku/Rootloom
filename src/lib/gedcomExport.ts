import type { FlexDate } from "../types/domain";
import type { GenealogyGraph } from "../types/graph";

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const TAGS = [
  "_RL_FAMILY_NAME", "_RL_HALL", "_RL_HOME", "_RL_POEM", "_RL_OFFSET", "_RL_NOTES",
  "_RL_ID", "_RL_COURTESY", "_RL_ART", "_RL_GEN_NUM", "_RL_GEN_CHAR", "_RL_BRANCH",
  "_RL_LIVING", "_RL_DATE", "_RL_REL", "_RL_ORDER", "_RL_UNION", "_RL_END",
  "_RL_SHA256", "_RL_EVENT_TYPE", "_RL_PERSON_XREF", "_RL_AVATAR_SHA256",
  "_RL_MIDDLE", "_RL_MEDIA_ROLE", "_RL_MEDIA_ORDER", "_RL_CUSTOM",
  "_RL_FOREIGN_NAME1", "_RL_FOREIGN_NAME2", "_RL_ALIAS", "_RL_RESIDENCE",
  "_RL_OCCUPATION", "_RL_ORG", "_RL_JOB_TITLE", "_RL_EDUCATION", "_RL_ALMA_MATER",
  "_RL_PHONE1", "_RL_PHONE2", "_RL_EMAIL1", "_RL_EMAIL2", "_RL_IM1", "_RL_IM2",
  "_RL_IM3", "_RL_SOCIAL_URL1", "_RL_SOCIAL_URL2", "_RL_BLOOD_TYPE",
  "_RL_RELIGION", "_RL_PERSON_NOTES",
];

function escapeValue(value: string): string {
  return value.startsWith("@") ? `@${value}` : value;
}
function line(out: string[], level: number, tag: string, value = ""): void {
  const escaped = escapeValue(value);
  out.push(escaped ? `${level} ${tag} ${escaped}` : `${level} ${tag}`);
}
function ptr(out: string[], level: number, tag: string, xref: string): void {
  out.push(`${level} ${tag} ${xref}`);
}
function multiline(out: string[], level: number, tag: string, text: string): void {
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  line(out, level, tag, lines[0] ?? "");
  for (const cont of lines.slice(1)) line(out, level + 1, "CONT", cont);
}
function clean(value: string): string {
  return value.replace(/\r\n/g, " ").replace(/[\r\n]/g, " ").trim();
}
function formatDate(d: FlexDate): string {
  const prefix = d.calendar === "lunar" ? "@#DLUNAR@ " : "";
  let core: string;
  if (d.year !== null && d.month !== null && d.day !== null) {
    core = `${d.day} ${MONTHS[d.month - 1] ?? "JAN"} ${d.year}`;
  } else if (d.year !== null && d.month !== null) {
    core = `${MONTHS[d.month - 1] ?? "JAN"} ${d.year}`;
  } else if (d.year !== null) {
    core = `${d.year}`;
  } else {
    return d.rawText ?? "";
  }
  if (d.precision === "circa") return `${prefix}ABT ${core}`;
  if (d.precision === "before") return `${prefix}BEF ${core}`;
  if (d.precision === "after") return `${prefix}AFT ${core}`;
  if (d.precision === "between") {
    return d.endYear !== null ? `${prefix}BET ${core} AND ${d.endYear}` : `${prefix}${core}`;
  }
  return `${prefix}${core}`;
}
function writeDate(out: string[], level: number, d: FlexDate): void {
  const formatted = formatDate(d);
  if (!formatted) return;
  line(out, level, "DATE", formatted);
  if (d.calendar === "lunar" || d.rawText !== null || d.isLeapMonth === true) {
    line(out, level + 1, "_RL_DATE", JSON.stringify(d));
  }
}
function optionalLine(out: string[], level: number, tag: string, value: string | null): void {
  if (value === null) return;
  const trimmed = clean(value);
  if (trimmed) line(out, level, tag, trimmed);
}

export function exportGedcom(graph: GenealogyGraph): string {
  const out: string[] = [];
  line(out, 0, "HEAD");
  line(out, 1, "GEDC");
  line(out, 2, "VERS", "7.0");
  line(out, 1, "SOUR", "ROOTLOOM");
  line(out, 2, "NAME", "溯脉 · Rootloom");
  line(out, 2, "VERS", "0.1.0");
  line(out, 1, "SCHMA");
  for (const tag of TAGS) {
    line(out, 2, "TAG", `${tag} https://rootloom.app/gedcom/${tag}`);
  }
  const meta = graph.meta;
  if (meta.familyName) line(out, 1, "_RL_FAMILY_NAME", meta.familyName);
  if (meta.hallName) line(out, 1, "_RL_HALL", meta.hallName);
  if (meta.ancestralHome) line(out, 1, "_RL_HOME", meta.ancestralHome);
  if (meta.generationPoem) line(out, 1, "_RL_POEM", meta.generationPoem);
  line(out, 1, "_RL_OFFSET", String(meta.generationOffset));
  if (meta.notes) multiline(out, 1, "_RL_NOTES", meta.notes);

  const personXref = new Map<string, string>();
  graph.persons.forEach((p, i) => personXref.set(p.id, `@I${i + 1}@`));
  const familyXref = new Map<string, string>();
  graph.families.forEach((f, i) => familyXref.set(f.id, `@F${i + 1}@`));
  const mediaXref = new Map<string, string>();
  graph.mediaAssets.forEach((m, i) => mediaXref.set(m.sha256, `@O${i + 1}@`));

  const personEvents = new Map<string, typeof graph.events>();
  const familyEvents = new Map<string, typeof graph.events>();
  for (const ev of graph.events) {
    if (ev.deletedAt !== null) continue;
    const target = ev.familyId ? familyEvents : ev.personId ? personEvents : null;
    const key = ev.familyId ?? ev.personId;
    if (!target || !key) continue;
    const list = target.get(key) ?? [];
    list.push(ev);
    target.set(key, list);
  }

  for (const p of graph.persons) {
    if (p.deletedAt !== null) continue;
    const xref = personXref.get(p.id)!;
    out.push(`0 ${xref} INDI`);
    line(out, 1, "_RL_ID", p.id);
    const middle = p.middleName?.trim() || null;
    line(out, 1, "NAME", middle ? `${p.givenName} ${middle} /${p.surname}/` : `${p.givenName} /${p.surname}/`);
    if (p.givenName) line(out, 2, "GIVN", p.givenName);
    if (p.surname) line(out, 2, "SURN", p.surname);
    if (middle) line(out, 2, "_RL_MIDDLE", middle);
    if (p.courtesyName) {
      line(out, 2, "NICK", p.courtesyName);
      line(out, 1, "_RL_COURTESY", p.courtesyName);
    }
    if (p.artName) line(out, 1, "_RL_ART", p.artName);
    line(out, 1, "SEX", p.gender === "M" ? "M" : p.gender === "F" ? "F" : p.gender === "O" ? "X" : "U");
    if (p.generationNum !== null) line(out, 1, "_RL_GEN_NUM", String(p.generationNum));
    if (p.generationChar) line(out, 1, "_RL_GEN_CHAR", p.generationChar);
    if (p.branchName) line(out, 1, "_RL_BRANCH", p.branchName);
    line(out, 1, "_RL_LIVING", p.isLiving ? "1" : "0");
    if (p.birthDate || p.birthPlace) {
      line(out, 1, "BIRT");
      if (p.birthDate) writeDate(out, 2, p.birthDate);
      if (p.birthPlace) line(out, 2, "PLAC", p.birthPlace);
    }
    if (p.deathDate || !p.isLiving) {
      line(out, 1, "DEAT", p.deathDate ? "" : "Y");
      if (p.deathDate) writeDate(out, 2, p.deathDate);
    }
    if (p.burialPlace) {
      line(out, 1, "BURI");
      line(out, 2, "PLAC", p.burialPlace);
    }
    if (p.avatarAssetHash) {
      line(out, 1, "_RL_AVATAR_SHA256", p.avatarAssetHash);
      const mx = mediaXref.get(p.avatarAssetHash);
      if (mx) {
        ptr(out, 1, "OBJE", mx);
        line(out, 2, "_RL_MEDIA_ROLE", "avatar");
      }
    }
    p.lifePhotoHashes.forEach((hash, idx) => {
      const mx = mediaXref.get(hash);
      if (!mx) return;
      ptr(out, 1, "OBJE", mx);
      line(out, 2, "_RL_MEDIA_ROLE", "life_photo");
      line(out, 2, "_RL_MEDIA_ORDER", String(idx));
    });
    optionalLine(out, 1, "_RL_FOREIGN_NAME1", p.foreignName1);
    optionalLine(out, 1, "_RL_FOREIGN_NAME2", p.foreignName2);
    optionalLine(out, 1, "_RL_ALIAS", p.alias);
    optionalLine(out, 1, "_RL_RESIDENCE", p.currentResidence);
    optionalLine(out, 1, "_RL_OCCUPATION", p.occupation);
    optionalLine(out, 1, "_RL_ORG", p.organization);
    optionalLine(out, 1, "_RL_JOB_TITLE", p.jobTitle);
    optionalLine(out, 1, "_RL_EDUCATION", p.highestEducation);
    optionalLine(out, 1, "_RL_ALMA_MATER", p.almaMater);
    optionalLine(out, 1, "_RL_PHONE1", p.phone1);
    optionalLine(out, 1, "_RL_PHONE2", p.phone2);
    optionalLine(out, 1, "_RL_EMAIL1", p.email1);
    optionalLine(out, 1, "_RL_EMAIL2", p.email2);
    optionalLine(out, 1, "_RL_IM1", p.imAccount1);
    optionalLine(out, 1, "_RL_IM2", p.imAccount2);
    optionalLine(out, 1, "_RL_IM3", p.imAccount3);
    optionalLine(out, 1, "_RL_SOCIAL_URL1", p.socialUrl1);
    optionalLine(out, 1, "_RL_SOCIAL_URL2", p.socialUrl2);
    optionalLine(out, 1, "_RL_BLOOD_TYPE", p.bloodType);
    optionalLine(out, 1, "_RL_RELIGION", p.religion);
    if (p.notes) multiline(out, 1, "_RL_PERSON_NOTES", p.notes);
    if (p.bioMarkdown) multiline(out, 1, "NOTE", p.bioMarkdown);
    if (Object.keys(p.customFields ?? {}).length > 0) {
      line(out, 1, "_RL_CUSTOM", JSON.stringify(p.customFields));
    }
    for (const ev of personEvents.get(p.id) ?? []) {
      line(out, 1, "EVEN", ev.title);
      line(out, 2, "TYPE", ev.title);
      line(out, 2, "_RL_EVENT_TYPE", ev.eventType);
      if (ev.eventDate) writeDate(out, 2, ev.eventDate);
      if (ev.place) line(out, 2, "PLAC", ev.place);
      if (ev.description) multiline(out, 2, "NOTE", ev.description);
      if (ev.sourceCitation) line(out, 2, "SOUR", ev.sourceCitation);
    }
  }

  for (const f of graph.families) {
    if (f.deletedAt !== null) continue;
    out.push(`0 ${familyXref.get(f.id)!} FAM`);
    line(out, 1, "_RL_ID", f.id);
    if (f.partner1Id && personXref.has(f.partner1Id)) ptr(out, 1, "HUSB", personXref.get(f.partner1Id)!);
    if (f.partner2Id && personXref.has(f.partner2Id)) ptr(out, 1, "WIFE", personXref.get(f.partner2Id)!);
    line(out, 1, "_RL_UNION", f.unionType);
    if (f.startDate) {
      line(out, 1, "MARR");
      writeDate(out, 2, f.startDate);
    }
    if (f.endDate) {
      line(out, 1, f.unionType === "divorced" ? "DIV" : "_RL_END");
      writeDate(out, 2, f.endDate);
    }
    if (f.notes) multiline(out, 1, "NOTE", f.notes);
    const children = graph.familyChildren
      .filter((fc) => fc.deletedAt === null && fc.familyId === f.id)
      .sort((a, b) => a.birthOrder - b.birthOrder);
    for (const fc of children) {
      const cx = personXref.get(fc.childId);
      if (!cx) continue;
      ptr(out, 1, "CHIL", cx);
      line(out, 2, "_RL_REL", fc.relationType);
      line(out, 2, "_RL_ORDER", String(fc.birthOrder));
    }
    for (const ev of familyEvents.get(f.id) ?? []) {
      line(out, 1, "EVEN", ev.title);
      line(out, 2, "TYPE", ev.title);
      line(out, 2, "_RL_EVENT_TYPE", ev.eventType);
      if (ev.personId && personXref.has(ev.personId)) ptr(out, 2, "_RL_PERSON_XREF", personXref.get(ev.personId)!);
      if (ev.eventDate) writeDate(out, 2, ev.eventDate);
      if (ev.place) line(out, 2, "PLAC", ev.place);
      if (ev.description) multiline(out, 2, "NOTE", ev.description);
      if (ev.sourceCitation) line(out, 2, "SOUR", ev.sourceCitation);
    }
  }

  graph.mediaAssets.forEach((m, idx) => {
    const dot = m.filename.lastIndexOf(".");
    const ext = dot >= 0 && dot < m.filename.length - 1 ? m.filename.slice(dot + 1).toLowerCase() : "bin";
    out.push(`0 @O${idx + 1}@ OBJE`);
    line(out, 1, "FILE", `assets/${m.sha256}.${ext}`);
    line(out, 2, "FORM", m.mimeType);
    if (m.caption) line(out, 2, "TITL", m.caption);
    line(out, 1, "_RL_SHA256", m.sha256);
  });
  line(out, 0, "TRLR");
  return `${out.join("\n")}\n`;
}
