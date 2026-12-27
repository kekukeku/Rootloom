pub mod adapters;
pub mod credentials;
pub mod crypto;
pub mod engine;
pub mod merge;
pub mod oauth;
pub mod types;

use crate::db::Database;
use crate::error::AppResult;
use crate::sync::types::{SyncConfig, SyncStatusSnapshot};

const SYNC_CONFIG_KEY: &str = "sync_config_json";

pub fn load_sync_config(db: &Database) -> AppResult<SyncConfig> {
    match db.get_vault_state(SYNC_CONFIG_KEY)? {
        Some(raw) if !raw.trim().is_empty() => Ok(serde_json::from_str(&raw)?),
        _ => Ok(SyncConfig::default()),
    }
}

pub fn save_sync_config(db: &Database, config: &SyncConfig) -> AppResult<()> {
    let raw = serde_json::to_string(config)?;
    db.set_vault_state(SYNC_CONFIG_KEY, &raw)
}

pub fn get_sync_status(db: &Database) -> AppResult<SyncStatusSnapshot> {
    let config = load_sync_config(db)?;
    let pending_ops = db.pending_oplog_count()?;
    Ok(SyncStatusSnapshot {
        config,
        pending_ops,
        has_github_token: credentials::has_secret("github_token"),
        has_google_token: credentials::has_secret("google_access_token"),
        has_onedrive_token: credentials::has_secret("onedrive_access_token"),
        has_saved_passphrase: credentials::has_secret("e2ee_passphrase"),
    })
}
