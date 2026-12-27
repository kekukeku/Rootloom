use tauri::State;

use crate::error::AppResult;
use crate::sync::credentials;
use crate::sync::engine::{build_adapter, run_sync_with_adapter};
use crate::sync::oauth;
use crate::sync::types::{
    ConflictResolution, GithubDeviceFlowStart, SyncConfig, SyncProviderKind, SyncRunResult,
    SyncStatusSnapshot,
};
use crate::sync::{get_sync_status as load_status, load_sync_config, save_sync_config as persist_config};
use crate::AppState;

#[tauri::command]
pub fn get_sync_status(state: State<'_, AppState>) -> AppResult<SyncStatusSnapshot> {
    load_status(&state.db)
}

#[tauri::command]
pub fn save_sync_config(
    state: State<'_, AppState>,
    config: SyncConfig,
) -> AppResult<SyncStatusSnapshot> {
    persist_config(&state.db, &config)?;
    load_status(&state.db)
}

#[tauri::command]
pub fn set_sync_secret(key: String, value: String) -> AppResult<()> {
    credentials::set_secret(&key, &value)
}

#[tauri::command]
pub fn clear_sync_secret(key: String) -> AppResult<()> {
    credentials::delete_secret(&key)
}

#[tauri::command]
pub async fn test_sync_connection(state: State<'_, AppState>) -> AppResult<String> {
    let config = load_sync_config(&state.db)?;
    let adapter = build_adapter(&config)?;
    adapter.test_connection().await
}

#[tauri::command]
pub async fn run_sync_now(
    state: State<'_, AppState>,
    passphrase: Option<String>,
    resolutions: Option<Vec<ConflictResolution>>,
) -> AppResult<SyncRunResult> {
    let mut config = load_sync_config(&state.db)?;
    let adapter = build_adapter(&config)?;
    let res = run_sync_with_adapter(
        &state.db,
        adapter.as_ref(),
        config.e2ee_enabled,
        passphrase.as_deref(),
        resolutions.as_deref().unwrap_or(&[]),
    )
    .await?;

    if res.status == "synced" {
        config.last_synced_at = Some(res.last_synced_at);
        config.last_commit_summary = Some(res.commit_summary.clone());
        persist_config(&state.db, &config)?;
    }

    Ok(res)
}

#[tauri::command]
pub async fn start_oauth_pkce(
    provider: SyncProviderKind,
    client_id: String,
) -> AppResult<String> {
    oauth::run_oauth_pkce(provider, &client_id).await
}

#[tauri::command]
pub async fn start_github_device_flow(client_id: String) -> AppResult<GithubDeviceFlowStart> {
    oauth::start_github_device_flow(&client_id).await
}

#[tauri::command]
pub async fn poll_github_device_flow(
    client_id: String,
    device_code: String,
) -> AppResult<String> {
    oauth::poll_github_device_flow(&client_id, &device_code).await
}
