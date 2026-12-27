import { describe, expect, it } from "vitest";

import type { SyncConflictItem } from "../types/sync";
import {
  buildLwwResolutions,
  formatSyncTimestamp,
  groupConflictsByEntity,
} from "./syncHelpers";

const SAMPLE_CONFLICTS: SyncConflictItem[] = [
  {
    entityType: "person",
    entityId: "p1",
    entityLabel: "林德怀",
    fieldName: "courtesyName",
    fieldLabel: "字",
    baseValue: "慕溪",
    localValue: "慕溪A",
    remoteValue: "慕溪B",
    localUpdatedAt: 1000,
    remoteUpdatedAt: 2000,
    recommended: "remote",
  },
  {
    entityType: "person",
    entityId: "p1",
    entityLabel: "林德怀",
    fieldName: "birthPlace",
    fieldLabel: "出生地",
    baseValue: "苏州",
    localValue: "吴县",
    remoteValue: "木渎",
    localUpdatedAt: 3000,
    remoteUpdatedAt: 2000,
    recommended: "local",
  },
  {
    entityType: "event",
    entityId: "e1",
    entityLabel: "修谱",
    fieldName: "place",
    fieldLabel: "地点",
    baseValue: null,
    localValue: "上海",
    remoteValue: "杭州",
    localUpdatedAt: 1500,
    remoteUpdatedAt: 1600,
    recommended: "remote",
  },
];

describe("syncHelpers", () => {
  it("groups conflicts by entity", () => {
    const groups = groupConflictsByEntity(SAMPLE_CONFLICTS);
    expect(groups).toHaveLength(2);
    expect(groups[0].entityLabel).toBe("林德怀");
    expect(groups[0].items).toHaveLength(2);
    expect(groups[1].entityLabel).toBe("修谱");
  });

  it("builds LWW resolutions using recommended side", () => {
    const res = buildLwwResolutions(SAMPLE_CONFLICTS);
    expect(res).toEqual([
      { entityType: "person", entityId: "p1", fieldName: "courtesyName", choice: "remote" },
      { entityType: "person", entityId: "p1", fieldName: "birthPlace", choice: "local" },
      { entityType: "event", entityId: "e1", fieldName: "place", choice: "remote" },
    ]);
  });

  it("formats microsecond timestamps safely", () => {
    expect(formatSyncTimestamp(null)).toBe("尚未同步");
    expect(formatSyncTimestamp(0)).toBe("尚未同步");
    expect(formatSyncTimestamp(1700000000_000_000)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });
});
