use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenealogyMeta {
    pub family_name: String,
    pub hall_name: String,
    pub ancestral_home: String,
    pub generation_poem: String,
    pub generation_offset: i32,
    pub notes: String,
    pub updated_at: i64,
    pub device_id: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMetaInput {
    pub family_name: Option<String>,
    pub hall_name: Option<String>,
    pub ancestral_home: Option<String>,
    pub generation_poem: Option<String>,
    pub generation_offset: Option<i32>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateBlankGenealogyInput {
    pub family_name: String,
    pub hall_name: String,
    #[serde(default)]
    pub ancestral_home: String,
    #[serde(default)]
    pub generation_poem: String,
    #[serde(default = "default_offset")]
    pub generation_offset: i32,
    pub founder_surname: String,
    pub founder_given_name: String,
}

fn default_offset() -> i32 {
    1
}
