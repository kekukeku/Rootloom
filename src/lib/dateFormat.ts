import type { FlexDate, Person } from "../types/domain";

export function formatShortYear(date: FlexDate | null): string | null {
  if (!date) return null;
  if (date.year !== null) {
    if (date.precision === "circa") return `约${date.year}`;
    if (date.precision === "before") return `${date.year}前`;
    if (date.precision === "after") return `${date.year}后`;
    if (date.precision === "between" && date.endYear !== null) {
      return `${date.year}–${date.endYear}`;
    }
    return date.calendar === "lunar" ? `农${date.year}` : `${date.year}`;
  }
  if (date.rawText) return date.rawText;
  return null;
}

export function formatLifespan(person: Person): string {
  const b = formatShortYear(person.birthDate);
  const d = formatShortYear(person.deathDate);
  if (b && d) return `${b} – ${d}`;
  if (b && person.isLiving) return `${b} – 至今`;
  if (b && !person.isLiving) return `${b} – 已故`;
  if (d) return `卒于 ${d}`;
  return person.isLiving ? "生年未详 · 在世" : "生卒未详";
}

export function formatFlexDateDetail(date: FlexDate | null): string {
  if (!date) return "未记录";
  if (date.rawText && date.calendar === "lunar") {
    return date.year ? `${date.rawText} (${date.year})` : date.rawText;
  }
  if (date.rawText && !date.year) {
    return date.rawText;
  }
  const parts: string[] = [];
  if (date.calendar === "lunar") parts.push("农历");
  if (date.precision === "circa") parts.push("约");
  if (date.precision === "before") parts.push("早于");
  if (date.precision === "after") parts.push("晚于");

  if (date.year !== null) {
    if (date.precision === "exact" && date.month && date.day) {
      parts.push(
        `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`
      );
    } else if (date.month) {
      parts.push(`${date.year}年${date.month}月`);
    } else if (date.precision === "between" && date.endYear !== null) {
      parts.push(`${date.year} 至 ${date.endYear}年`);
    } else {
      parts.push(`${date.year}年`);
    }
  }
  if (date.rawText && !parts.includes(date.rawText)) {
    parts.push(`（${date.rawText}）`);
  }
  return parts.join(" ") || "未记录";
}

export function fullName(
  person: Pick<Person, "surname" | "givenName"> & {
    middleName?: string | null;
  }
): string {
  const combined = `${person.surname}${person.middleName ?? ""}${person.givenName}`.trim();
  return combined || "未具名";
}

export function createEmptyFlexDate(): FlexDate {
  return {
    calendar: "gregorian",
    precision: "year",
    year: null,
    month: null,
    day: null,
    isLeapMonth: false,
    endYear: null,
    rawText: null,
  };
}
