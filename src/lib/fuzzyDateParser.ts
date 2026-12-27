import type { FlexDate } from "../types/domain";

const ERA_BASE_YEAR: Record<string, { base: number; lunarDefault: boolean }> = {
  康熙: { base: 1661, lunarDefault: true },
  雍正: { base: 1722, lunarDefault: true },
  乾隆: { base: 1735, lunarDefault: true },
  嘉庆: { base: 1795, lunarDefault: true },
  嘉慶: { base: 1795, lunarDefault: true },
  道光: { base: 1820, lunarDefault: true },
  咸丰: { base: 1850, lunarDefault: true },
  咸豐: { base: 1850, lunarDefault: true },
  同治: { base: 1861, lunarDefault: true },
  光绪: { base: 1874, lunarDefault: true },
  光緒: { base: 1874, lunarDefault: true },
  宣统: { base: 1908, lunarDefault: true },
  宣統: { base: 1908, lunarDefault: true },
  民国: { base: 1911, lunarDefault: false },
  民國: { base: 1911, lunarDefault: false },
};

const DIGIT_MAP: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  元: 1,
  正: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

function parseChineseNumber(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  if (s === "元" || s === "正") return 1;
  if (s === "冬") return 11;
  if (s === "腊" || s === "臘") return 12;

  const cleaned = s.replace(/^初/, "");
  if (!cleaned) return null;

  let result = 0;
  let current = 0;
  for (const ch of cleaned) {
    if (ch === "廿") {
      result += 20;
      current = 0;
    } else if (ch === "卅") {
      result += 30;
      current = 0;
    } else if (ch === "十") {
      result += (current === 0 ? 1 : current) * 10;
      current = 0;
    } else if (ch in DIGIT_MAP) {
      current = DIGIT_MAP[ch];
    } else {
      return null;
    }
  }
  result += current;
  return result > 0 ? result : null;
}

function parseLunarMonth(text: string): { month: number; isLeap: boolean } | null {
  const leapMatch = /(闰|閏)?(正月|冬月|腊月|臘月|[一二三四五六七八九十\d]{1,3}月)/.exec(text);
  if (!leapMatch) return null;
  const isLeap = Boolean(leapMatch[1]);
  const monthToken = leapMatch[2].replace(/月$/, "");
  const month = parseChineseNumber(monthToken);
  if (!month || month < 1 || month > 12) return null;
  return { month, isLeap };
}

function parseLunarDay(text: string): number | null {
  const afterMonth = text.replace(
    /^.*?(?:正月|冬月|腊月|臘月|[一二三四五六七八九十\d]{1,3}月)/,
    ""
  );
  const match = /(初[一二三四五六七八九十]|廿[一二三四五六七八九]?|卅|三十|二十[一二三四五六七八九]?|十[一二三四五六七八九]?|[一二三四五六七八九]|\d{1,2})(?:日)?/.exec(
    afterMonth
  );
  if (!match) return null;
  const day = parseChineseNumber(match[1]);
  if (!day || day < 1 || day > 30) return null;
  return day;
}

/**
 * Parses common Chinese archival, imperial-era, lunar, and fuzzy date strings
 * into a structured `FlexDate`.
 */
export function parseFuzzyChineseDate(input: string): FlexDate | null {
  const raw = input.trim();
  if (!raw) return null;

  // 1. Between range: e.g. "1920-1925" or "1920至1925" or "1920年-1925年"
  const betweenMatch = /^(\d{3,4})\s*年?\s*(?:[-–~至到])\s*(\d{3,4})\s*年?$/.exec(raw);
  if (betweenMatch) {
    const start = Number(betweenMatch[1]);
    const end = Number(betweenMatch[2]);
    return {
      calendar: "gregorian",
      precision: "between",
      year: start,
      month: null,
      day: null,
      isLeapMonth: false,
      endYear: end,
      rawText: raw,
    };
  }

  // 2. Era reign / Republic dates: e.g. "民国十年春", "光绪二十四年冬月十四"
  const eraNames = Object.keys(ERA_BASE_YEAR).join("|");
  const eraRegex = new RegExp(`(?:清)?(${eraNames})([元一二三四五六七八九十廿卅\\d]{1,4})年(.*)`);
  const eraMatch = eraRegex.exec(raw);
  if (eraMatch) {
    const eraInfo = ERA_BASE_YEAR[eraMatch[1]];
    const eraYear = parseChineseNumber(eraMatch[2]);
    if (eraInfo && eraYear !== null) {
      const year = eraInfo.base + eraYear;
      const tail = eraMatch[3] ?? "";
      const hasSeasonOrFuzzy = /[春夏秋冬约約]/.test(tail);
      const isLunar =
        eraInfo.lunarDefault || /农历|農曆|阴历|陰曆|冬月|腊月|臘月|正月|初|廿|闰|閏/.test(tail);
      const parsedMonth = parseLunarMonth(tail);
      const parsedDay = parsedMonth ? parseLunarDay(tail) : null;

      let precision: FlexDate["precision"] = "year";
      if (parsedMonth && parsedDay) precision = "exact";
      else if (parsedMonth) precision = "month";
      else if (hasSeasonOrFuzzy) precision = "circa";

      return {
        calendar: isLunar ? "lunar" : "gregorian",
        precision,
        year,
        month: parsedMonth?.month ?? null,
        day: parsedDay,
        isLeapMonth: parsedMonth?.isLeap ?? false,
        endYear: null,
        rawText: raw,
      };
    }
  }

  // 3. Explicit ISO date: 1982-03-28 or 1982/03/28
  const isoMatch = /^(\d{3,4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/.exec(raw);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = isoMatch[3] ? Number(isoMatch[3]) : null;
    return {
      calendar: "gregorian",
      precision: day ? "exact" : "month",
      year,
      month: month >= 1 && month <= 12 ? month : null,
      day: day && day >= 1 && day <= 31 ? day : null,
      isLeapMonth: false,
      endYear: null,
      rawText: null,
    };
  }

  // 4. Fuzzy / Gregorian / Lunar numeric year strings
  const isLunar = /农历|農曆|阴历|陰曆|冬月|腊月|臘月|正月|初[一二三四五六七八九十]|闰|閏/.test(raw);
  const yearMatch = /(\d{3,4})/.exec(raw);
  if (yearMatch) {
    const year = Number(yearMatch[1]);
    let precision: FlexDate["precision"] | null = null;
    if (/^(?:约|大約|大约|circa|c\.)/i.test(raw) || /左右/.test(raw)) {
      precision = "circa";
    } else if (/早于|早於|之前|before/i.test(raw) || /\d{3,4}\s*年?\s*前/.test(raw)) {
      precision = "before";
    } else if (/晚于|晚於|之后|之後|after/i.test(raw) || /\d{3,4}\s*年?\s*后/.test(raw)) {
      precision = "after";
    }

    const mdMatch = /(\d{3,4})\s*年\s*(\d{1,2})\s*月(?:\s*(\d{1,2})\s*日?)?/.exec(raw);
    const month = mdMatch ? Number(mdMatch[2]) : parseLunarMonth(raw)?.month ?? null;
    const isLeapMonth = parseLunarMonth(raw)?.isLeap ?? false;
    const day = mdMatch && mdMatch[3] ? Number(mdMatch[3]) : month ? parseLunarDay(raw) : null;

    if (!precision) {
      if (month && day) precision = "exact";
      else if (month) precision = "month";
      else precision = "year";
    }

    return {
      calendar: isLunar ? "lunar" : "gregorian",
      precision,
      year,
      month: month && month >= 1 && month <= 12 ? month : null,
      day: day && day >= 1 && day <= 31 ? day : null,
      isLeapMonth,
      endYear: null,
      rawText: precision !== "exact" && precision !== "year" && precision !== "month" || isLunar ? raw : null,
    };
  }

  return null;
}

/**
 * Formats an approximate lunar calendar representation for an exact Gregorian date
 * using the runtime's built-in `Intl.DateTimeFormat` Chinese calendar engine.
 */
export function approxLunarDisplay(date: FlexDate | null): string | null {
  if (
    !date ||
    date.calendar !== "gregorian" ||
    date.year === null ||
    date.month === null ||
    date.day === null
  ) {
    return null;
  }
  if (date.year < 1900 || date.year > 2100) return null;
  try {
    const dt = new Date(Date.UTC(date.year, date.month - 1, date.day, 12, 0, 0));
    if (Number.isNaN(dt.getTime())) return null;
    return new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    }).format(dt);
  } catch {
    return null;
  }
}
