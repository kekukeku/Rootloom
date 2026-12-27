use serde::Serialize;

use super::event::LifeEvent;
use super::family::{Family, FamilyChild};
use super::media::MediaAsset;
use super::meta::GenealogyMeta;
use super::person::Person;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenealogyGraph {
    pub meta: GenealogyMeta,
    pub persons: Vec<Person>,
    pub families: Vec<Family>,
    pub family_children: Vec<FamilyChild>,
    pub events: Vec<LifeEvent>,
    pub media_assets: Vec<MediaAsset>,
    pub suggested_focal_id: Option<String>,
}
