import { useState } from "react";
import { Sparkles, X } from "lucide-react";

import type { CalendarKind, DatePrecision, FlexDate } from "../../types/domain";
import { approxLunarDisplay, parseFuzzyChineseDate } from "../../lib/fuzzyDateParser";

interface FlexDatePickerProps {
  label: string;
  value: FlexDate | null;
  onChange: (next: FlexDate | null) => void;
}

export function FlexDatePicker({ label, value, onChange }: FlexDatePickerProps) {
  const [fuzzyInput, setFuzzyInput] = useState("");
  const [parseFeedback, setParseFeedback] = useState<string | null>(null);

  const calendar: CalendarKind = value?.calendar ?? "gregorian";
  const precision: DatePrecision = value?.precision ?? "exact";
  const year = value?.year ?? "";
  const month = value?.month ?? "";
  const day = value?.day ?? "";
  const endYear = value?.endYear ?? "";
  const isLeapMonth = Boolean(value?.isLeapMonth);
  const rawText = value?.rawText ?? "";

  const patch = (partial: Partial<FlexDate>) => {
    const base: FlexDate = value ?? {
      calendar: "gregorian",
      precision: "year",
      year: null,
      month: null,
      day: null,
      isLeapMonth: false,
      endYear: null,
      rawText: null,
    };
    const next: FlexDate = { ...base, ...partial };
    if (
      next.year === null &&
      next.endYear === null &&
      (!next.rawText || !next.rawText.trim())
    ) {
      onChange(null);
    } else {
      onChange(next);
    }
  };

  const handleParse = () => {
    const parsed = parseFuzzyChineseDate(fuzzyInput);
    if (!parsed) {
      setParseFeedback("未能识别，请尝试：民国十年春 / 光绪二十四年冬月十四 / 约1905 / 1920-1925");
      return;
    }
    onChange(parsed);
    setParseFeedback(
      `已解析：${parsed.calendar === "lunar" ? "农历" : "公历"} · ${parsed.year ?? "?"}年${
        parsed.month ? `${parsed.isLeapMonth ? "闰" : ""}${parsed.month}月` : ""
      }${parsed.day ? `${parsed.day}日` : ""}`
    );
    setFuzzyInput("");
  };

  const lunarHint = approxLunarDisplay(value);

  return (
    <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]/75 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--ink-secondary)]">
          {label}
        </span>
        <div className="flex items-center gap-1.5">
          <select
            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--ink-primary)] outline-none"
            value={calendar}
            onChange={(e) => patch({ calendar: e.target.value as CalendarKind })}
          >
            <option value="gregorian">公历</option>
            <option value="lunar">农历</option>
          </select>
          <select
            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--ink-primary)] outline-none"
            value={precision}
            onChange={(e) => patch({ precision: e.target.value as DatePrecision })}
          >
            <option value="exact">精确</option>
            <option value="year">仅年份</option>
            <option value="month">年月</option>
            <option value="circa">约略</option>
            <option value="before">早于</option>
            <option value="after">晚于</option>
            <option value="between">区间</option>
          </select>
          {value && (
            <button
              type="button"
              onClick={() => {
                onChange(null);
                setParseFeedback(null);
              }}
              className="rounded p-0.5 text-[var(--ink-muted)] hover:text-[var(--accent-vermilion)]"
              title="清空日期"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Quick fuzzy Chinese / era parser */}
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={fuzzyInput}
          onChange={(e) => setFuzzyInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleParse();
            }
          }}
          placeholder="智能解析：如 民国十年春 / 光绪廿四年冬月十四"
          className="archival-input py-1 text-[11px]"
        />
        <button
          type="button"
          onClick={handleParse}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--accent-vermilion)]/40 bg-[var(--accent-vermilion-soft)] px-2 py-1 text-[11px] font-medium text-[var(--accent-vermilion)] hover:opacity-90"
        >
          <Sparkles className="h-3 w-3" />
          解析
        </button>
      </div>

      {parseFeedback && (
        <p className="text-[10px] text-[var(--accent-indigo)]">{parseFeedback}</p>
      )}

      {/* Structured numeric fields */}
      {precision === "between" ? (
        <div className="grid grid-cols-2 gap-2">
          <input
            type="number"
            placeholder="起始年"
            className="archival-input py-1 text-xs"
            value={year}
            onChange={(e) =>
              patch({ year: e.target.value.trim() ? Number(e.target.value) : null })
            }
          />
          <input
            type="number"
            placeholder="结束年"
            className="archival-input py-1 text-xs"
            value={endYear}
            onChange={(e) =>
              patch({ endYear: e.target.value.trim() ? Number(e.target.value) : null })
            }
          />
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          <input
            type="number"
            placeholder="年"
            className="archival-input py-1 text-xs"
            value={year}
            onChange={(e) =>
              patch({ year: e.target.value.trim() ? Number(e.target.value) : null })
            }
          />
          <input
            type="number"
            min={1}
            max={12}
            placeholder="月"
            className="archival-input py-1 text-xs"
            value={month}
            onChange={(e) =>
              patch({ month: e.target.value.trim() ? Number(e.target.value) : null })
            }
          />
          <input
            type="number"
            min={1}
            max={31}
            placeholder="日"
            className="archival-input py-1 text-xs"
            value={day}
            onChange={(e) =>
              patch({ day: e.target.value.trim() ? Number(e.target.value) : null })
            }
          />
        </div>
      )}

      {calendar === "lunar" && (
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--ink-secondary)]">
          <input
            type="checkbox"
            checked={isLeapMonth}
            onChange={(e) => patch({ isLeapMonth: e.target.checked })}
            className="accent-[var(--accent-vermilion)]"
          />
          <span>闰月</span>
        </label>
      )}

      <input
        type="text"
        placeholder="原始表述备注（可选）"
        className="archival-input py-1 text-[11px]"
        value={rawText}
        onChange={(e) => patch({ rawText: e.target.value || null })}
      />

      {lunarHint && (
        <p className="text-[10px] text-[var(--ink-muted)]">
          约合农历：{lunarHint}
        </p>
      )}
    </div>
  );
}
