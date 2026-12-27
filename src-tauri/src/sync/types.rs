use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SyncProviderKind {
    #[default]
    LocalFolder,
    Github,
    GoogleDrive,
    Onedrive,
    Webdav,
    S3,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfig {
    pub provider: SyncProviderKind,
    #[serde(default)]
    pub local_folder_path: String,
    #[serde(default)]
    pub github_owner: String,
    #[serde(default)]
    pub github_repo: String,
    #[serde(default = "default_branch")]
    pub github_branch: String,
    #[serde(default)]
    pub google_client_id: String,
    #[serde(default)]
    pub onedrive_client_id: String,
    #[serde(default)]
    pub github_client_id: String,
    #[serde(default)]
    pub e2ee_enabled: bool,
    pub last_synced_at: Option<i64>,
    pub last_commit_summary: Option<String>,
}

fn default_branch() -> String {
    "main".to_string()
}

impl Default for SyncConfig {
    fn default() -> Self {
        Self {
            provider: SyncProviderKind::LocalFolder,
            local_folder_path: String::new(),
            github_owner: String::new(),
            github_repo: String::new(),
            github_branch: default_branch(),
            google_client_id: String::new(),
            onedrive_client_id: String::new(),
            github_client_id: String::new(),
            e2ee_enabled: false,
            last_synced_at: None,
            last_commit_summary: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatusSnapshot {
    pub config: SyncConfig,
    pub pending_ops: usize,
    pub has_github_token: bool,
    pub has_google_token: bool,
    pub has_onedrive_token: bool,
    pub has_saved_passphrase: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ManifestEntry {
    pub sha256: String,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub size_bytes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncManifest {
    pub schema_version: u32,
    pub device_id: String,
    pub updated_at: i64,
    pub encrypted: bool,
    pub kdf_salt_b64: Option<String>,
    pub entities: BTreeMap<String, ManifestEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConflictItem {
    pub entity_type: String,
    pub entity_id: String,
    pub entity_label: String,
    pub field_name: String,
    pub field_label: String,
    pub base_value: Option<String>,
    pub local_value: String,
    pub remote_value: String,
    pub local_updated_at: i64,
    pub remote_updated_at: i64,
    pub recommended: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictResolution {
    pub entity_type: String,
    pub entity_id: String,
    pub field_name: String,
    pub choice: String, // "local" | "remote"
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRunResult {
    pub status: String, // "synced" | "conflict"
    pub uploaded_count: usize,
    pub downloaded_count: usize,
    pub deleted_count: usize,
    pub commit_summary: String,
    pub conflicts: Vec<SyncConflictItem>,
    pub last_synced_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubDeviceFlowStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub interval_secs: u64,
    pub expires_in: u64,
}
