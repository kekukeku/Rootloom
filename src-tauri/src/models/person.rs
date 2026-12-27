use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::date::FlexDate;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum Gender {
    M,
    F,
    O,
    #[default]
    U,
}

impl Gender {
    pub fn as_str(&self) -> &'static str {
        match self {
            Gender::M => "M",
            Gender::F => "F",
            Gender::O => "O",
            Gender::U => "U",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "M" => Gender::M,
            "F" => Gender::F,
            "O" => Gender::O,
            _ => Gender::U,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub id: String,
    pub surname: String,
    pub given_name: String,
    pub courtesy_name: Option<String>,
    pub art_name: Option<String>,
    pub gender: Gender,
    pub generation_num: Option<i32>,
    pub generation_char: Option<String>,
    pub branch_name: Option<String>,
    pub birth_date: Option<FlexDate>,
    pub death_date: Option<FlexDate>,
    pub is_living: bool,
    pub birth_place: Option<String>,
    pub burial_place: Option<String>,
    pub avatar_asset_hash: Option<String>,
    pub bio_markdown: String,
    pub custom_fields: Value,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub device_id: String,
}

impl Person {
    pub fn full_name(&self) -> String {
        format!("{}{}", self.surname, self.given_name)
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CreatePersonInput {
    pub surname: String,
    pub given_name: String,
    pub courtesy_name: Option<String>,
    pub art_name: Option<String>,
    #[serde(default)]
    pub gender: Gender,
    pub generation_num: Option<i32>,
    pub generation_char: Option<String>,
    pub branch_name: Option<String>,
    pub birth_date: Option<FlexDate>,
    pub death_date: Option<FlexDate>,
    #[serde(default = "default_living")]
    pub is_living: bool,
    pub birth_place: Option<String>,
    pub burial_place: Option<String>,
    pub avatar_asset_hash: Option<String>,
    #[serde(default)]
    pub bio_markdown: String,
    pub custom_fields: Option<Value>,
}

fn default_living() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePersonInput {
    pub id: String,
    pub surname: Option<String>,
    pub given_name: Option<String>,
    pub courtesy_name: Option<Option<String>>,
    pub art_name: Option<Option<String>>,
    pub gender: Option<Gender>,
    pub generation_num: Option<Option<i32>>,
    pub generation_char: Option<Option<String>>,
    pub branch_name: Option<Option<String>>,
    pub birth_date: Option<Option<FlexDate>>,
    pub death_date: Option<Option<FlexDate>>,
    pub is_living: Option<bool>,
    pub birth_place: Option<Option<String>>,
    pub burial_place: Option<Option<String>>,
    pub avatar_asset_hash: Option<Option<String>>,
    pub bio_markdown: Option<String>,
    pub custom_fields: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPersonResult {
    pub person: Person,
    pub snippet: Option<String>,
}
