import { describe, expect, it } from "vitest";

import { approxLunarDisplay, parseFuzzyChineseDate } from "./fuzzyDateParser";

describe("parseFuzzyChineseDate", () => {
  it("parses Republic of China fuzzy era date", () => {
    const d = parseFuzzyChineseDate("民国十年春");
    expect(d).not.toBeNull();
    expect(d?.year).toBe(1921);
    expect(d?.calendar).toBe("gregorian");
    expect(d?.precision).toBe("circa");
    expect(d?.rawText).toBe("民国十年春");
  });

  it("parses Qing dynasty lunar date with month and day", () => {
    const d = parseFuzzyChineseDate("光绪二十四年冬月十四");
    expect(d).not.toBeNull();
    expect(d?.year).toBe(1898);
    expect(d?.calendar).toBe("lunar");
    expect(d?.month).toBe(11);
    expect(d?.day).toBe(14);
    expect(d?.precision).toBe("exact");
  });

  it("parses leap lunar month correctly", () => {
    const d = parseFuzzyChineseDate("农历1984年闰十月初五");
    expect(d).not.toBeNull();
    expect(d?.calendar).toBe("lunar");
    expect(d?.year).toBe(1984);
    expect(d?.month).toBe(10);
    expect(d?.day).toBe(5);
    expect(d?.isLeapMonth).toBe(true);
  });

  it("parses approximate, before, after, and between ranges", () => {
    expect(parseFuzzyChineseDate("约1905")?.precision).toBe("circa");
    expect(parseFuzzyChineseDate("约1905")?.year).toBe(1905);

    expect(parseFuzzyChineseDate("1930年前")?.precision).toBe("before");
    expect(parseFuzzyChineseDate("早于1930")?.year).toBe(1930);

    expect(parseFuzzyChineseDate("晚于1950")?.precision).toBe("after");

    const range = parseFuzzyChineseDate("1920-1925");
    expect(range?.precision).toBe("between");
    expect(range?.year).toBe(1920);
    expect(range?.endYear).toBe(1925);
  });

  it("parses standard ISO and Chinese Gregorian dates", () => {
    const iso = parseFuzzyChineseDate("1982-03-28");
    expect(iso?.year).toBe(1982);
    expect(iso?.month).toBe(3);
    expect(iso?.day).toBe(28);
    expect(iso?.precision).toBe("exact");

    const cn = parseFuzzyChineseDate("1952年5月11日");
    expect(cn?.year).toBe(1952);
    expect(cn?.month).toBe(5);
    expect(cn?.day).toBe(11);
  });

  it("formats approximate lunar display for valid Gregorian dates", () => {
    const d = parseFuzzyChineseDate("1982-03-28");
    const lunar = approxLunarDisplay(d);
    expect(typeof lunar).toBe("string");
    expect((lunar ?? "").length).toBeGreaterThan(2);
  });
});
