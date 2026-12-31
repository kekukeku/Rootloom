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
    #[serde(default)]
    pub middle_name: Option<String>,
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
    #[serde(default)]
    pub life_photo_hashes: Vec<String>,
    #[serde(default)]
    pub foreign_name1: Option<String>,
    #[serde(default)]
    pub foreign_name2: Option<String>,
    #[serde(default)]
    pub alias: Option<String>,
    #[serde(default)]
    pub current_residence: Option<String>,
    #[serde(default)]
    pub occupation: Option<String>,
    #[serde(default)]
    pub organization: Option<String>,
    #[serde(default)]
    pub job_title: Option<String>,
    #[serde(default)]
    pub highest_education: Option<String>,
    #[serde(default)]
    pub alma_mater: Option<String>,
    #[serde(default)]
    pub phone1: Option<String>,
    #[serde(default)]
    pub phone2: Option<String>,
    #[serde(default)]
    pub email1: Option<String>,
    #[serde(default)]
    pub email2: Option<String>,
    #[serde(default)]
    pub im_account1: Option<String>,
    #[serde(default)]
    pub im_account2: Option<String>,
    #[serde(default)]
    pub im_account3: Option<String>,
    #[serde(default)]
    pub social_url1: Option<String>,
    #[serde(default)]
    pub social_url2: Option<String>,
    #[serde(default)]
    pub blood_type: Option<String>,
    #[serde(default)]
    pub religion: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    pub bio_markdown: String,
    pub custom_fields: Value,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub device_id: String,
}

impl Person {
    pub fn full_name(&self) -> String {
        format!(
            "{}{}{}",
            self.surname,
            self.middle_name.as_deref().unwrap_or(""),
            self.given_name
        )
        .trim()
        .to_string()
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CreatePersonInput {
    pub surname: String,
    #[serde(default)]
    pub middle_name: Option<String>,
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
    pub life_photo_hashes: Vec<String>,
    #[serde(default)]
    pub foreign_name1: Option<String>,
    #[serde(default)]
    pub foreign_name2: Option<String>,
    #[serde(default)]
    pub alias: Option<String>,
    #[serde(default)]
    pub current_residence: Option<String>,
    #[serde(default)]
    pub occupation: Option<String>,
    #[serde(default)]
    pub organization: Option<String>,
    #[serde(default)]
    pub job_title: Option<String>,
    #[serde(default)]
    pub highest_education: Option<String>,
    #[serde(default)]
    pub alma_mater: Option<String>,
    #[serde(default)]
    pub phone1: Option<String>,
    #[serde(default)]
    pub phone2: Option<String>,
    #[serde(default)]
    pub email1: Option<String>,
    #[serde(default)]
    pub email2: Option<String>,
    #[serde(default)]
    pub im_account1: Option<String>,
    #[serde(default)]
    pub im_account2: Option<String>,
    #[serde(default)]
    pub im_account3: Option<String>,
    #[serde(default)]
    pub social_url1: Option<String>,
    #[serde(default)]
    pub social_url2: Option<String>,
    #[serde(default)]
    pub blood_type: Option<String>,
    #[serde(default)]
    pub religion: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub bio_markdown: String,
    pub custom_fields: Option<Value>,
}

fn default_living() -> bool {
    true
}

fn deserialize_double_option<'de, T, D>(de: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Option::<T>::deserialize(de).map(Some)
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePersonInput {
    pub id: String,
    pub surname: Option<String>,
    pub given_name: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub middle_name: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub courtesy_name: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub art_name: Option<Option<String>>,
    pub gender: Option<Gender>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub generation_num: Option<Option<i32>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub generation_char: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub branch_name: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub birth_date: Option<Option<FlexDate>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub death_date: Option<Option<FlexDate>>,
    pub is_living: Option<bool>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub birth_place: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub burial_place: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub avatar_asset_hash: Option<Option<String>>,
    #[serde(default)]
    pub life_photo_hashes: Option<Vec<String>>,
    #[serde(default)]
    pub added_life_photo_paths: Option<Vec<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub foreign_name1: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub foreign_name2: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub alias: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub current_residence: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub occupation: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub organization: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub job_title: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub highest_education: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub alma_mater: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub phone1: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub phone2: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub email1: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub email2: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub im_account1: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub im_account2: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub im_account3: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub social_url1: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub social_url2: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub blood_type: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub religion: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub notes: Option<Option<String>>,
    #[serde(default)]
    pub avatar_file_path: Option<String>,
    pub bio_markdown: Option<String>,
    pub custom_fields: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPersonResult {
    pub person: Person,
    pub snippet: Option<String>,
}
