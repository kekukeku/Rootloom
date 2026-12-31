use std::collections::{BTreeSet, HashMap};

use serde_json::{Map, Value};

use crate::sync::types::{ConflictResolution, SyncConflictItem};

pub struct MergeOutcome {
    pub merged: Value,
    pub conflicts: Vec<SyncConflictItem>,
    pub changed_vs_local: bool,
    pub changed_vs_remote: bool,
}

pub(crate) fn field_label_cn(field: &str) -> &'static str {
    match field {
        "id" => "标识",
        "surname" => "姓氏",
        "middleName" => "中间名",
        "givenName" => "名",
        "courtesyName" => "字",
        "artName" => "号",
        "gender" => "性别",
        "generationNum" => "世代数",
        "generationChar" => "字辈",
        "branchName" => "房支",
        "birthDate" => "出生日期",
        "deathDate" => "卒年日期",
        "isLiving" => "在世状态",
        "birthPlace" => "出生地",
        "burialPlace" => "葬地",
        "bioMarkdown" => "生平传记",
        "customFields" => "扩展字段",
        "avatarAssetHash" => "头像附件",
        "lifePhotoHashes" => "生活照",
        "partner1Id" => "配偶一",
        "partner2Id" => "配偶二",
        "unionType" => "婚姻状态",
        "startDate" => "开始日期",
        "endDate" => "结束日期",
        "foreignName1" => "外文名1",
        "foreignName2" => "外文名2",
        "alias" => "别名",
        "currentResidence" => "现居地",
        "occupation" => "职业",
        "organization" => "单位",
        "jobTitle" => "职称",
        "highestEducation" => "最高学历",
        "almaMater" => "毕业院校",
        "phone1" => "电话1",
        "phone2" => "电话2",
        "email1" => "电子信箱1",
        "email2" => "电子信箱2",
        "imAccount1" => "即时通讯账号1",
        "imAccount2" => "即时通讯账号2",
        "imAccount3" => "即时通讯账号3",
        "socialUrl1" => "社群网页1",
        "socialUrl2" => "社群网页2",
        "bloodType" => "血型",
        "religion" => "宗教信仰",
        "notes" => "备注",
        "relationType" => "亲缘关系",
        "birthOrder" => "排行",
        "eventType" => "事件类型",
        "title" => "标题",
        "eventDate" => "事件日期",
        "place" => "地点",
        "description" => "描述",
        "sourceCitation" => "史料来源",
        "familyName" => "家族名称",
        "hallName" => "堂号",
        "ancestralHome" => "祖籍",
        "generationPoem" => "字辈诗",
        "generationOffset" => "起始世代号",
        "updatedAt" => "更新时间",
        "deviceId" => "设备标识",
        "deletedAt" => "删除状态（墓碑）",
        _ => "字段",
    }
}

fn value_preview(v: &Value) -> String {
    match v {
        Value::Null => "（空）".to_string(),
        Value::String(s) if s.is_empty() => "（空）".to_string(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => if *b { "是" } else { "否" }.to_string(),
        other => serde_json::to_string(other).unwrap_or_else(|_| other.to_string()),
    }
}

fn read_ts(obj: &Map<String, Value>) -> i64 {
    obj.get("updatedAt")
        .and_then(Value::as_i64)
        .unwrap_or(0)
}

fn is_meta_field(name: &str) -> bool {
    matches!(name, "updatedAt" | "deviceId" | "id" | "familyId" | "childId")
}

/// Performs deterministic 3-way field-level merge between `local` and `remote`
/// JSON objects using optional `base` snapshot and explicit user `resolutions`.
pub fn merge_json_entity(
    entity_type: &str,
    entity_id: &str,
    entity_label: &str,
    base_opt: Option<&Value>,
    local: &Value,
    remote: &Value,
    resolutions: &[ConflictResolution],
) -> MergeOutcome {
    let local_obj = local.as_object().cloned().unwrap_or_default();
    let remote_obj = remote.as_object().cloned().unwrap_or_default();
    let base_obj = base_opt.and_then(Value::as_object);

    let local_ts = read_ts(&local_obj);
    let remote_ts = read_ts(&remote_obj);

    let res_map: HashMap<&str, &str> = resolutions
        .iter()
        .filter(|r| r.entity_type == entity_type && r.entity_id == entity_id)
        .map(|r| (r.field_name.as_str(), r.choice.as_str()))
        .collect();

    let mut all_keys: BTreeSet<String> = BTreeSet::new();
    for k in local_obj.keys() {
        all_keys.insert(k.clone());
    }
    for k in remote_obj.keys() {
        all_keys.insert(k.clone());
    }
    if let Some(b) = base_obj {
        for k in b.keys() {
            all_keys.insert(k.clone());
        }
    }

    let mut merged = Map::new();
    let null_val = Value::Null;
    let mut conflicts: Vec<SyncConflictItem> = Vec::new();
    let mut changed_vs_local = false;
    let mut changed_vs_remote = false;

    for key in all_keys {
        if key == "updatedAt" {
            merged.insert(key, Value::from(local_ts.max(remote_ts)));
            continue;
        }
        if key == "deviceId" {
            let winner = if local_ts >= remote_ts {
                local_obj.get("deviceId")
            } else {
                remote_obj.get("deviceId")
            };
            if let Some(w) = winner {
                merged.insert(key, w.clone());
            }
            continue;
        }

        let lv = local_obj.get(&key).unwrap_or(&Value::Null);
        let rv = remote_obj.get(&key).unwrap_or(&Value::Null);

        if is_meta_field(&key) {
            let chosen = if !lv.is_null() { lv } else { rv };
            merged.insert(key, chosen.clone());
            continue;
        }

        if lv == rv {
            merged.insert(key, lv.clone());
            continue;
        }

        let bv_opt = base_obj.map(|b| b.get(&key).unwrap_or(&null_val));

        // 3-way clean merge when only one side changed relative to base
        if let Some(bv) = bv_opt {
            if lv == bv {
                merged.insert(key, rv.clone());
                changed_vs_local = true;
                continue;
            }
            if rv == bv {
                merged.insert(key, lv.clone());
                changed_vs_remote = true;
                continue;
            }
        } else if key == "deletedAt" {
            // Tombstone check when no base exists: if one deleted and timestamps differ cleanly
            if !rv.is_null() && remote_ts > local_ts {
                merged.insert(key, rv.clone());
                changed_vs_local = true;
                continue;
            }
            if !lv.is_null() && local_ts > remote_ts {
                merged.insert(key, lv.clone());
                changed_vs_remote = true;
                continue;
            }
        }

        // Concurrent conflicting modification on the same field
        if let Some(choice) = res_map.get(key.as_str()) {
            if *choice == "remote" {
                merged.insert(key, rv.clone());
                changed_vs_local = true;
            } else {
                merged.insert(key, lv.clone());
                changed_vs_remote = true;
            }
        } else {
            let recommended = if local_ts >= remote_ts {
                "local"
            } else {
                "remote"
            };
            conflicts.push(SyncConflictItem {
                entity_type: entity_type.to_string(),
                entity_id: entity_id.to_string(),
                entity_label: entity_label.to_string(),
                field_name: key.clone(),
                field_label: field_label_cn(&key).to_string(),
                base_value: bv_opt.map(value_preview),
                local_value: value_preview(lv),
                remote_value: value_preview(rv),
                local_updated_at: local_ts,
                remote_updated_at: remote_ts,
                recommended: recommended.to_string(),
            });
            // Tentatively hold recommended value in merged output (won't be written while conflicts > 0)
            merged.insert(
                key,
                if recommended == "local" {
                    lv.clone()
                } else {
                    rv.clone()
                },
            );
        }
    }

    MergeOutcome {
        merged: Value::Object(merged),
        conflicts,
        changed_vs_local,
        changed_vs_remote,
    }
}
