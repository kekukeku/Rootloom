use tauri::State;

use crate::error::AppResult;
use crate::models::{
    CreateFamilyInput, Family, FamilyChild, LinkChildInput, QuickRelationInput,
    QuickRelationResult, UpdateFamilyInput,
};
use crate::AppState;

#[tauri::command]
pub fn create_family(state: State<'_, AppState>, input: CreateFamilyInput) -> AppResult<Family> {
    state.db.create_family(input)
}

#[tauri::command]
pub fn update_family(state: State<'_, AppState>, input: UpdateFamilyInput) -> AppResult<Family> {
    state.db.update_family(input)
}

#[tauri::command]
pub fn add_quick_relation(
    state: State<'_, AppState>,
    input: QuickRelationInput,
) -> AppResult<QuickRelationResult> {
    state.db.add_quick_relation(input)
}

#[tauri::command]
pub fn link_child(state: State<'_, AppState>, input: LinkChildInput) -> AppResult<FamilyChild> {
    state.db.link_child(input)
}

#[tauri::command]
pub fn unlink_child(
    state: State<'_, AppState>,
    family_id: String,
    child_id: String,
) -> AppResult<()> {
    state.db.unlink_child(&family_id, &child_id)
}
