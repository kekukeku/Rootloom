use std::fs;
use std::path::Path;

use base64::Engine;
use tauri::State;

use crate::db::snapshot::BackupSummary;
use crate::error::{AppError, AppResult};
use crate::gedcom::{self, ImportSummary};
use crate::AppState;

#[tauri::command]
pub fn export_gedcom_to_path(
    state: State<'_, AppState>,
    path: String,
) -> AppResult<ImportSummary> {
    let graph = state.db.load_graph()?;
    let text = gedcom::serializer::export_gedcom(&graph);
    fs::write(Path::new(&path), text.as_bytes())?;
    Ok(ImportSummary {
        persons_imported: graph.persons.len(),
        families_imported: graph.families.len(),
        events_imported: graph.events.len(),
        media_imported: 0,
        format: "GEDCOM 7.0".to_string(),
    })
}

#[tauri::command]
pub fn import_gedcom_from_path(
    state: State<'_, AppState>,
    path: String,
    replace_existing: bool,
) -> AppResult<ImportSummary> {
    let text = fs::read_to_string(Path::new(&path))?;
    gedcom::import_gedcom_into_db(&state.db, &text, replace_existing)
}

#[tauri::command]
pub fn export_gdz_to_path(state: State<'_, AppState>, path: String) -> AppResult<ImportSummary> {
    gedcom::export_gdz_to_path(&state.db, Path::new(&path))
}

#[tauri::command]
pub fn import_gdz_from_path(
    state: State<'_, AppState>,
    path: String,
    replace_existing: bool,
) -> AppResult<ImportSummary> {
    gedcom::import_gdz_from_path(&state.db, Path::new(&path), replace_existing)
}

#[tauri::command]
pub fn export_snapshot_zip(
    state: State<'_, AppState>,
    path: String,
) -> AppResult<BackupSummary> {
    state.db.export_snapshot_zip(Path::new(&path))
}

#[tauri::command]
pub fn restore_snapshot_zip(
    state: State<'_, AppState>,
    path: String,
) -> AppResult<BackupSummary> {
    state.db.restore_snapshot_zip(Path::new(&path))
}

#[tauri::command]
pub fn write_binary_file(path: String, base64_data: String) -> AppResult<u64> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data.trim())
        .map_err(|e| AppError::Validation(format!("无效的 Base64 数据: {}", e)))?;
    fs::write(Path::new(&path), &bytes)?;
    Ok(bytes.len() as u64)
}
