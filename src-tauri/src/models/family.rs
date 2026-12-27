use serde::{Deserialize, Serialize};

use super::date::FlexDate;
use super::person::{CreatePersonInput, Person};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum UnionType {
    #[default]
    Marriage,
    Partnership,
    Divorced,
    Widowed,
}

impl UnionType {
    pub fn as_str(&self) -> &'static str {
        match self {
            UnionType::Marriage => "marriage",
            UnionType::Partnership => "partnership",
            UnionType::Divorced => "divorced",
            UnionType::Widowed => "widowed",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "partnership" => UnionType::Partnership,
            "divorced" => UnionType::Divorced,
            "widowed" => UnionType::Widowed,
            _ => UnionType::Marriage,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ChildRelationType {
    #[default]
    Biological,
    Adopted,
    HeirIn,
    HeirOut,
    Step,
}

impl ChildRelationType {
    pub fn as_str(&self) -> &'static str {
        match self {
            ChildRelationType::Biological => "biological",
            ChildRelationType::Adopted => "adopted",
            ChildRelationType::HeirIn => "heir_in",
            ChildRelationType::HeirOut => "heir_out",
            ChildRelationType::Step => "step",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "adopted" => ChildRelationType::Adopted,
            "heir_in" => ChildRelationType::HeirIn,
            "heir_out" => ChildRelationType::HeirOut,
            "step" => ChildRelationType::Step,
            _ => ChildRelationType::Biological,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Family {
    pub id: String,
    pub partner1_id: Option<String>,
    pub partner2_id: Option<String>,
    pub union_type: UnionType,
    pub start_date: Option<FlexDate>,
    pub end_date: Option<FlexDate>,
    pub notes: String,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub device_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FamilyChild {
    pub family_id: String,
    pub child_id: String,
    pub relation_type: ChildRelationType,
    pub birth_order: i32,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub device_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateFamilyInput {
    pub partner1_id: Option<String>,
    pub partner2_id: Option<String>,
    #[serde(default)]
    pub union_type: UnionType,
    pub start_date: Option<FlexDate>,
    pub end_date: Option<FlexDate>,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateFamilyInput {
    pub id: String,
    pub partner1_id: Option<Option<String>>,
    pub partner2_id: Option<Option<String>>,
    pub union_type: Option<UnionType>,
    pub start_date: Option<Option<FlexDate>>,
    pub end_date: Option<Option<FlexDate>>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkChildInput {
    pub family_id: String,
    pub child_id: String,
    #[serde(default)]
    pub relation_type: ChildRelationType,
    pub birth_order: Option<i32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QuickRelationKind {
    Parents,
    Spouse,
    Child,
    Sibling,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickRelationInput {
    pub anchor_person_id: String,
    pub kind: QuickRelationKind,
    pub target_family_id: Option<String>,
    pub child_relation_type: Option<ChildRelationType>,
    pub union_type: Option<UnionType>,
    pub person: Option<CreatePersonInput>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickRelationResult {
    pub created_person: Person,
    pub family: Family,
    pub family_child: Option<FamilyChild>,
}
