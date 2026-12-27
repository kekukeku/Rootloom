use tauri::State;

use crate::error::AppResult;
use crate::models::{CreateEventInput, LifeEvent, UpdateEventInput};
use crate::AppState;

#[tauri::command]
pub fn create_event(state: State<'_, AppState>, input: CreateEventInput) -> AppResult<LifeEvent> {
    state.db.create_event(input)
}

#[tauri::command]
pub fn update_event(state: State<'_, AppState>, input: UpdateEventInput) -> AppResult<LifeEvent> {
    state.db.update_event(input)
}

#[tauri::command]
pub fn delete_event(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.db.delete_event(&id)
}
