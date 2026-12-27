use serde::{Deserialize, Serialize};

use super::date::FlexDate;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LifeEvent {
    pub id: String,
    pub person_id: Option<String>,
    pub family_id: Option<String>,
    pub event_type: String,
    pub title: String,
    pub event_date: Option<FlexDate>,
    pub place: Option<String>,
    pub description: String,
    pub source_citation: Option<String>,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub device_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateEventInput {
    pub person_id: Option<String>,
    pub family_id: Option<String>,
    pub event_type: String,
    pub title: String,
    pub event_date: Option<FlexDate>,
    pub place: Option<String>,
    #[serde(default)]
    pub description: String,
    pub source_citation: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateEventInput {
    pub id: String,
    pub event_type: Option<String>,
    pub title: Option<String>,
    pub event_date: Option<Option<FlexDate>>,
    pub place: Option<Option<String>>,
    pub description: Option<String>,
    pub source_citation: Option<Option<String>>,
}
