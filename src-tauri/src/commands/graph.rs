use tauri::State;

use crate::error::AppResult;
use crate::models::{CreateBlankGenealogyInput, GenealogyGraph, GenealogyMeta, UpdateMetaInput};
use crate::AppState;

#[tauri::command]
pub fn load_graph(state: State<'_, AppState>) -> AppResult<GenealogyGraph> {
    state.db.load_graph()
}

#[tauri::command]
pub fn get_meta(state: State<'_, AppState>) -> AppResult<GenealogyMeta> {
    state.db.get_meta()
}

#[tauri::command]
pub fn update_meta(state: State<'_, AppState>, input: UpdateMetaInput) -> AppResult<GenealogyMeta> {
    state.db.update_meta(input)
}

#[tauri::command]
pub fn reset_with_sample(state: State<'_, AppState>) -> AppResult<GenealogyGraph> {
    state.db.reset_with_sample()?;
    state.db.load_graph()
}

#[tauri::command]
pub fn create_blank_genealogy(
    state: State<'_, AppState>,
    input: CreateBlankGenealogyInput,
) -> AppResult<GenealogyGraph> {
    state.db.create_blank_genealogy(input)?;
    state.db.load_graph()
}
