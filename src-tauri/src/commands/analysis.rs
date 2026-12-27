use tauri::State;

use crate::analysis::{kinship, validator};
use crate::error::AppResult;
use crate::models::{KinshipResult, ValidationReport};
use crate::AppState;

#[tauri::command]
pub fn compute_kinship(
    state: State<'_, AppState>,
    from_id: String,
    to_id: String,
) -> AppResult<KinshipResult> {
    let graph = state.db.load_graph()?;
    kinship::compute_kinship(&graph, &from_id, &to_id)
}

#[tauri::command]
pub fn validate_genealogy(state: State<'_, AppState>) -> AppResult<ValidationReport> {
    let graph = state.db.load_graph()?;
    Ok(validator::validate_genealogy(&graph))
}
