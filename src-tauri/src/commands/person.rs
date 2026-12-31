use std::path::Path;

use tauri::State;

use crate::db::Database;
use crate::error::AppResult;
use crate::models::{CreatePersonInput, Person, SearchPersonResult, UpdatePersonInput};
use crate::AppState;

#[tauri::command]
pub fn create_person(state: State<'_, AppState>, input: CreatePersonInput) -> AppResult<Person> {
    state.db.create_person(input)
}

#[tauri::command]
pub fn update_person(state: State<'_, AppState>, input: UpdatePersonInput) -> AppResult<Person> {
    state.db.update_person(input)
}

#[tauri::command]
pub fn soft_delete_person(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.db.soft_delete_person(&id)
}

#[tauri::command]
pub fn search_persons(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> AppResult<Vec<SearchPersonResult>> {
    state.db.search_persons(&query, limit.unwrap_or(20))
}

#[tauri::command]
pub fn preview_avatar_file(file_path: String) -> AppResult<String> {
    Database::preview_avatar_file(Path::new(&file_path))
}

#[tauri::command]
pub fn preview_image_file(file_path: String) -> AppResult<String> {
    Database::preview_image_file(Path::new(&file_path))
}

#[tauri::command]
pub fn get_media_data_url(state: State<'_, AppState>, sha256: String) -> AppResult<String> {
    state.db.get_media_data_url(&sha256)
}
