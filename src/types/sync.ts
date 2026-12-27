export type SyncProviderKind =
  | "local_folder"
  | "github"
  | "google_drive"
  | "onedrive"
  | "webdav"
  | "s3";

export interface SyncConfig {
  provider: SyncProviderKind;
  localFolderPath: string;
  githubOwner: string;
  githubRepo: string;
  githubBranch: string;
  googleClientId: string;
  onedriveClientId: string;
  githubClientId: string;
  e2eeEnabled: boolean;
  lastSyncedAt: number | null;
  lastCommitSummary: string | null;
}

export interface SyncStatusSnapshot {
  config: SyncConfig;
  pendingOps: number;
  hasGithubToken: boolean;
  hasGoogleToken: boolean;
  hasOnedriveToken: boolean;
  hasSavedPassphrase: boolean;
}

export interface SyncConflictItem {
  entityType: string;
  entityId: string;
  entityLabel: string;
  fieldName: string;
  fieldLabel: string;
  baseValue: string | null;
  localValue: string;
  remoteValue: string;
  localUpdatedAt: number;
  remoteUpdatedAt: number;
  recommended: "local" | "remote";
}

export interface ConflictResolution {
  entityType: string;
  entityId: string;
  fieldName: string;
  choice: "local" | "remote";
}

export interface SyncRunResult {
  status: "synced" | "conflict";
  uploadedCount: number;
  downloadedCount: number;
  deletedCount: number;
  commitSummary: string;
  conflicts: SyncConflictItem[];
  lastSyncedAt: number;
}

export interface GithubDeviceFlowStart {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  intervalSecs: number;
  expiresIn: number;
}
