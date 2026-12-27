use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KinshipStep {
    pub from_person_id: String,
    pub to_person_id: String,
    pub to_person_name: String,
    pub relation_code: String,
    pub relation_label: String,
    pub is_non_biological: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KinshipResult {
    pub connected: bool,
    pub from_person_id: String,
    pub to_person_id: String,
    pub from_name: String,
    pub to_name: String,
    pub title_from_to: String,
    pub title_to_from: String,
    pub generation_diff: i32,
    pub distance: usize,
    pub summary: String,
    pub path: Vec<KinshipStep>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ValidationSeverity {
    Error,
    Warning,
    Info,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationIssue {
    pub id: String,
    pub severity: ValidationSeverity,
    pub code: String,
    pub title: String,
    pub message: String,
    pub person_ids: Vec<String>,
    pub family_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationReport {
    pub total_issues: usize,
    pub error_count: usize,
    pub warning_count: usize,
    pub info_count: usize,
    pub issues: Vec<ValidationIssue>,
}
