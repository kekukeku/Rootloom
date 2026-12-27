import type { ConflictResolution, SyncConflictItem } from "../types/sync";

export interface GroupedEntityConflicts {
  key: string;
  entityType: string;
  entityId: string;
  entityLabel: string;
  items: SyncConflictItem[];
}

export function conflictFieldKey(item: Pick<SyncConflictItem, "entityType" | "entityId" | "fieldName">): string {
  return `${item.entityType}::${item.entityId}::${item.fieldName}`;
}

export function groupConflictsByEntity(
  conflicts: SyncConflictItem[]
): GroupedEntityConflicts[] {
  const groups = new Map<string, GroupedEntityConflicts>();
  for (const item of conflicts) {
    const key = `${item.entityType}::${item.entityId}`;
    const existing = groups.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      groups.set(key, {
        key,
        entityType: item.entityType,
        entityId: item.entityId,
        entityLabel: item.entityLabel,
        items: [item],
      });
    }
  }
  return Array.from(groups.values());
}

export function buildLwwResolutions(
  conflicts: SyncConflictItem[]
): ConflictResolution[] {
  return conflicts.map((c) => ({
    entityType: c.entityType,
    entityId: c.entityId,
    fieldName: c.fieldName,
    choice: c.recommended,
  }));
}

export function formatSyncTimestamp(tsUs: number | null): string {
  if (!tsUs || tsUs <= 0) return "尚未同步";
  const ms = Math.floor(tsUs / 1000);
  const dt = new Date(ms);
  if (Number.isNaN(dt.getTime())) return "尚未同步";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(
    dt.getHours()
  )}:${pad(dt.getMinutes())}`;
}
