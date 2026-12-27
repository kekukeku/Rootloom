use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaAsset {
    pub sha256: String,
    pub filename: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub caption: Option<String>,
    pub linked_person_ids: Vec<String>,
    pub linked_event_ids: Vec<String>,
    pub updated_at: i64,
    pub device_id: String,
}
