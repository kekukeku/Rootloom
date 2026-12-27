import { invoke } from "@tauri-apps/api/core";

import type {
  Family,
  FamilyChild,
  GenealogyMeta,
  LifeEvent,
  Person,
} from "../types/domain";
import type { GenealogyGraph } from "../types/graph";
import type {
  ConflictResolution,
  GithubDeviceFlowStart,
  SyncConfig,
  SyncProviderKind,
  SyncRunResult,
  SyncStatusSnapshot,
} from "../types/sync";
import type {
  AppErrorPayload,
  BackupSummary,
  CreateBlankGenealogyInput,
  CreateEventInput,
  CreateFamilyInput,
  CreatePersonInput,
  ImportSummary,
  KinshipResult,
  LinkChildInput,
  QuickRelationInput,
  QuickRelationResult,
  SearchPersonResult,
  UpdateEventInput,
  UpdateFamilyInput,
  UpdateMetaInput,
  UpdatePersonInput,
  ValidationReport,
} from "../types/ipc";

function isAppErrorPayload(err: unknown): err is AppErrorPayload {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    "message" in err &&
    typeof (err as AppErrorPayload).message === "string"
  );
}

export function formatIpcError(err: unknown): string {
  if (isAppErrorPayload(err)) {
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  if (typeof err === "string") {
    return err;
  }
  return "发生未知错误，请重试";
}

export const ipc = {
  loadGraph: () => invoke<GenealogyGraph>("load_graph"),
  getMeta: () => invoke<GenealogyMeta>("get_meta"),
  updateMeta: (input: UpdateMetaInput) =>
    invoke<GenealogyMeta>("update_meta", { input }),
  resetWithSample: () => invoke<GenealogyGraph>("reset_with_sample"),
  createBlankGenealogy: (input: CreateBlankGenealogyInput) =>
    invoke<GenealogyGraph>("create_blank_genealogy", { input }),

  createPerson: (input: CreatePersonInput) =>
    invoke<Person>("create_person", { input }),
  updatePerson: (input: UpdatePersonInput) =>
    invoke<Person>("update_person", { input }),
  softDeletePerson: (id: string) =>
    invoke<void>("soft_delete_person", { id }),
  searchPersons: (query: string, limit = 24) =>
    invoke<SearchPersonResult[]>("search_persons", { query, limit }),

  createFamily: (input: CreateFamilyInput) =>
    invoke<Family>("create_family", { input }),
  updateFamily: (input: UpdateFamilyInput) =>
    invoke<Family>("update_family", { input }),
  addQuickRelation: (input: QuickRelationInput) =>
    invoke<QuickRelationResult>("add_quick_relation", { input }),
  linkChild: (input: LinkChildInput) =>
    invoke<FamilyChild>("link_child", { input }),
  unlinkChild: (familyId: string, childId: string) =>
    invoke<void>("unlink_child", { familyId, childId }),

  createEvent: (input: CreateEventInput) =>
    invoke<LifeEvent>("create_event", { input }),
  updateEvent: (input: UpdateEventInput) =>
    invoke<LifeEvent>("update_event", { input }),
  deleteEvent: (id: string) => invoke<void>("delete_event", { id }),

  computeKinship: (fromId: string, toId: string) =>
    invoke<KinshipResult>("compute_kinship", { fromId, toId }),
  validateGenealogy: () => invoke<ValidationReport>("validate_genealogy"),

  exportGedcomToPath: (path: string) =>
    invoke<ImportSummary>("export_gedcom_to_path", { path }),
  importGedcomFromPath: (path: string, replaceExisting: boolean) =>
    invoke<ImportSummary>("import_gedcom_from_path", { path, replaceExisting }),
  exportGdzToPath: (path: string) =>
    invoke<ImportSummary>("export_gdz_to_path", { path }),
  importGdzFromPath: (path: string, replaceExisting: boolean) =>
    invoke<ImportSummary>("import_gdz_from_path", { path, replaceExisting }),
  exportSnapshotZip: (path: string) =>
    invoke<BackupSummary>("export_snapshot_zip", { path }),
  restoreSnapshotZip: (path: string) =>
    invoke<BackupSummary>("restore_snapshot_zip", { path }),
  writeBinaryFile: (path: string, base64Data: string) =>
    invoke<number>("write_binary_file", { path, base64Data }),

  getSyncStatus: () => invoke<SyncStatusSnapshot>("get_sync_status"),
  saveSyncConfig: (config: SyncConfig) =>
    invoke<SyncStatusSnapshot>("save_sync_config", { config }),
  setSyncSecret: (key: string, value: string) =>
    invoke<void>("set_sync_secret", { key, value }),
  clearSyncSecret: (key: string) =>
    invoke<void>("clear_sync_secret", { key }),
  testSyncConnection: () => invoke<string>("test_sync_connection"),
  runSyncNow: (
    passphrase?: string | null,
    resolutions?: ConflictResolution[]
  ) =>
    invoke<SyncRunResult>("run_sync_now", {
      passphrase: passphrase ?? null,
      resolutions: resolutions ?? [],
    }),
  startOauthPkce: (provider: SyncProviderKind, clientId: string) =>
    invoke<string>("start_oauth_pkce", { provider, clientId }),
  startGithubDeviceFlow: (clientId: string) =>
    invoke<GithubDeviceFlowStart>("start_github_device_flow", { clientId }),
  pollGithubDeviceFlow: (clientId: string, deviceCode: string) =>
    invoke<string>("poll_github_device_flow", { clientId, deviceCode }),
};
