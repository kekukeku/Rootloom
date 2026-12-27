// Milestone 4 reserved types for BYOS multi-cloud sync & E2EE.

export type SyncProviderKind =
  | "local_folder"
  | "github"
  | "google_drive"
  | "onedrive"
  | "webdav"
  | "s3";

export type SyncStatusState =
  | "offline"
  | "idle"
  | "syncing"
  | "conflict"
  | "error";

export interface SyncProviderConfig {
  provider: SyncProviderKind;
  displayName: string;
  e2eeEnabled: boolean;
  lastSyncedAt: number | null;
}

export interface SyncConflictField {
  entityType: "person" | "family" | "event" | "meta";
  entityId: string;
  fieldName: string;
  localValue: string;
  remoteValue: string;
  localUpdatedAt: number;
  remoteUpdatedAt: number;
}
