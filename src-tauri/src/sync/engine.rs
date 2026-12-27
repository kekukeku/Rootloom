use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::path::PathBuf;

use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::db::repository::FullSyncSnapshot;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{Family, FamilyChild, LifeEvent, MediaAsset, Person};
use crate::sync::adapters::github::GitHubAdapter;
use crate::sync::adapters::google_drive::GoogleDriveAdapter;
use crate::sync::adapters::local_folder::LocalFolderAdapter;
use crate::sync::adapters::onedrive::OneDriveAdapter;
use crate::sync::adapters::{BatchFile, StorageAdapter};
use crate::sync::credentials;
use crate::sync::crypto::{decrypt_bytes, derive_key_argon2id, encrypt_bytes, generate_salt_b64};
use crate::sync::merge::merge_json_entity;
use crate::sync::types::{
    ConflictResolution, ManifestEntry, SyncConfig, SyncConflictItem, SyncManifest,
    SyncProviderKind, SyncRunResult,
};

const MANIFEST_PATH: &str = "manifest.json";

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    hex::encode(h.finalize())
}

fn canonical_json_bytes(val: &Value) -> AppResult<Vec<u8>> {
    // serde_json serializes BTreeMap-backed objects deterministically; Value uses BTreeMap by default
    Ok(serde_json::to_vec_pretty(val)?)
}

fn asset_ext(filename: &str) -> String {
    std::path::Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .filter(|s| !s.is_empty() && s.len() <= 10 && s.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_else(|| "bin".to_string())
}

fn build_local_entity_map(
    snapshot: &FullSyncSnapshot,
) -> AppResult<BTreeMap<String, (String, String, String, Value, i64, Option<i64>)>> {
    // key -> (entity_type, entity_id, display_label, json_value, updated_at, deleted_at)
    let mut map = BTreeMap::new();

    map.insert(
        "data/meta.json".to_string(),
        (
            "meta".to_string(),
            "1".to_string(),
            snapshot.meta.family_name.clone(),
            serde_json::to_value(&snapshot.meta)?,
            snapshot.meta.updated_at,
            None,
        ),
    );

    for p in &snapshot.persons {
        map.insert(
            format!("data/persons/{}.json", p.id),
            (
                "person".to_string(),
                p.id.clone(),
                p.full_name(),
                serde_json::to_value(p)?,
                p.updated_at,
                p.deleted_at,
            ),
        );
    }

    for f in &snapshot.families {
        map.insert(
            format!("data/families/{}.json", f.id),
            (
                "family".to_string(),
                f.id.clone(),
                format!("家庭 {}", &f.id[..f.id.len().min(8)]),
                serde_json::to_value(f)?,
                f.updated_at,
                f.deleted_at,
            ),
        );
    }

    for fc in &snapshot.family_children {
        let cid = format!("{}__{}", fc.family_id, fc.child_id);
        map.insert(
            format!("data/family_children/{}.json", cid),
            (
                "family_child".to_string(),
                cid,
                "亲子关系".to_string(),
                serde_json::to_value(fc)?,
                fc.updated_at,
                fc.deleted_at,
            ),
        );
    }

    for ev in &snapshot.events {
        map.insert(
            format!("data/events/{}.json", ev.id),
            (
                "event".to_string(),
                ev.id.clone(),
                ev.title.clone(),
                serde_json::to_value(ev)?,
                ev.updated_at,
                ev.deleted_at,
            ),
        );
    }

    for m in &snapshot.media_assets {
        let ext = asset_ext(&m.filename);
        map.insert(
            format!("data/media/{}.json", m.sha256),
            (
                "media_asset".to_string(),
                m.sha256.clone(),
                m.filename.clone(),
                serde_json::to_value(m)?,
                m.updated_at,
                None,
            ),
        );
        let _ = ext;
    }

    Ok(map)
}

fn entity_id_from_key(key: &str) -> (String, String) {
    if key == "data/meta.json" {
        return ("meta".to_string(), "1".to_string());
    }
    let stem = std::path::Path::new(key)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(key)
        .to_string();
    if key.starts_with("data/persons/") {
        ("person".to_string(), stem)
    } else if key.starts_with("data/families/") {
        ("family".to_string(), stem)
    } else if key.starts_with("data/family_children/") {
        ("family_child".to_string(), stem)
    } else if key.starts_with("data/events/") {
        ("event".to_string(), stem)
    } else {
        ("media_asset".to_string(), stem)
    }
}

fn entity_label_from_value(entity_type: &str, val: &Value, fallback_id: &str) -> String {
    match entity_type {
        "person" => {
            let s = val.get("surname").and_then(Value::as_str).unwrap_or("");
            let g = val.get("givenName").and_then(Value::as_str).unwrap_or("");
            let full = format!("{}{}", s, g);
            if full.is_empty() { fallback_id.to_string() } else { full }
        }
        "event" => val
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or(fallback_id)
            .to_string(),
        "meta" => val
            .get("familyName")
            .and_then(Value::as_str)
            .unwrap_or("族谱元信息")
            .to_string(),
        _ => fallback_id.chars().take(8).collect(),
    }
}

pub fn build_adapter(config: &SyncConfig) -> AppResult<Box<dyn StorageAdapter>> {
    match config.provider {
        SyncProviderKind::LocalFolder => {
            if config.local_folder_path.trim().is_empty() {
                return Err(AppError::Validation("请先设置本地同步目录路径".to_string()));
            }
            Ok(Box::new(LocalFolderAdapter::new(PathBuf::from(
                config.local_folder_path.trim(),
            ))))
        }
        SyncProviderKind::Github => {
            let token = credentials::get_secret("github_token")
                .ok_or_else(|| AppError::Validation("未配置 GitHub Token（钥匙串为空）".to_string()))?;
            Ok(Box::new(GitHubAdapter::new(
                config.github_owner.clone(),
                config.github_repo.clone(),
                config.github_branch.clone(),
                token,
            )?))
        }
        SyncProviderKind::GoogleDrive => {
            let token = credentials::get_secret("google_access_token")
                .ok_or_else(|| AppError::Validation("请先完成 Google Drive OAuth 授权".to_string()))?;
            Ok(Box::new(GoogleDriveAdapter::new(token)?))
        }
        SyncProviderKind::Onedrive => {
            let token = credentials::get_secret("onedrive_access_token")
                .ok_or_else(|| AppError::Validation("请先完成 OneDrive OAuth 授权".to_string()))?;
            Ok(Box::new(OneDriveAdapter::new(token)?))
        }
        SyncProviderKind::Webdav | SyncProviderKind::S3 => Err(AppError::Validation(
            "WebDAV / S3 扩展接口已预留，当前版本请使用本地目录、GitHub、Google Drive 或 OneDrive".to_string(),
        )),
    }
}

pub async fn run_sync_with_adapter(
    db: &Database,
    adapter: &dyn StorageAdapter,
    e2ee_enabled: bool,
    passphrase_opt: Option<&str>,
    resolutions: &[ConflictResolution],
) -> AppResult<SyncRunResult> {
    let sync_start_oplog_seq = db.max_oplog_seq()?;
    let now_us = db.next_timestamp_us();
    let local_snapshot = db.load_all_sync_entities()?;
    let local_entities = build_local_entity_map(&local_snapshot)?;
    let local_base_raw = db.load_sync_base_map()?;

    // 1. Fetch remote manifest
    let remote_manifest: Option<SyncManifest> = match adapter.read_file(MANIFEST_PATH).await? {
        Some(bytes) => {
            let m: SyncManifest = serde_json::from_slice(&bytes)
                .map_err(|e| AppError::Validation(format!("远端 manifest.json 格式无效: {}", e)))?;
            Some(m)
        }
        None => None,
    };

    // Determine encryption mode & derive key once (never holding DB lock across await!)
    let use_encryption = e2ee_enabled || remote_manifest.as_ref().is_some_and(|m| m.encrypted);
    let (salt_b64, key_opt) = if use_encryption {
        let pass = passphrase_opt
            .map(str::to_string)
            .or_else(|| credentials::get_secret("e2ee_passphrase"))
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::Validation("已开启端到端加密，请提供主密码".to_string()))?;
        let salt = remote_manifest
            .as_ref()
            .and_then(|m| m.kdf_salt_b64.clone())
            .unwrap_or_else(generate_salt_b64);
        let key = derive_key_argon2id(&pass, &salt)?;
        (Some(salt), Some(key))
    } else {
        (None, None)
    };

    let remote_entities_index = remote_manifest
        .as_ref()
        .map(|m| m.entities.clone())
        .unwrap_or_default();

    let mut all_keys: BTreeSet<String> = BTreeSet::new();
    for k in local_entities.keys() {
        all_keys.insert(k.clone());
    }
    for k in remote_entities_index.keys() {
        all_keys.insert(k.clone());
    }

    let mut merged_values: BTreeMap<String, (String, Value, i64, Option<i64>)> = BTreeMap::new();
    let mut all_conflicts: Vec<SyncConflictItem> = Vec::new();
    let mut uploads: Vec<BatchFile> = Vec::new();
    let mut downloaded_count = 0usize;
    let mut uploaded_count = 0usize;
    let mut deleted_count = 0usize;
    let mut new_manifest_entities: BTreeMap<String, ManifestEntry> = BTreeMap::new();

    for key in all_keys {
        let local_entry = local_entities.get(&key);
        let remote_meta = remote_entities_index.get(&key);
        let base_val: Option<Value> = local_base_raw
            .get(&key)
            .and_then(|s| serde_json::from_str(s).ok());

        let (entity_type, _entity_id) = entity_id_from_key(&key);

        match (local_entry, remote_meta) {
            // Only local exists -> upload
            (Some((etype, _eid, _label, lval, lts, ldel)), None) => {
                let plain = canonical_json_bytes(lval)?;
                let wire = if let Some(ref k) = key_opt {
                    encrypt_bytes(k, &plain)?
                } else {
                    plain.clone()
                };
                let sha = sha256_hex(&plain);
                new_manifest_entities.insert(
                    key.clone(),
                    ManifestEntry {
                        sha256: sha,
                        updated_at: *lts,
                        deleted_at: *ldel,
                        size_bytes: wire.len(),
                    },
                );
                uploads.push(BatchFile {
                    path: key.clone(),
                    content: wire,
                });
                uploaded_count += 1;
                if ldel.is_some() {
                    deleted_count += 1;
                }
                merged_values.insert(key, (etype.clone(), lval.clone(), *lts, *ldel));
            }

            // Only remote exists -> download & apply locally
            (None, Some(rmeta)) => {
                let raw_bytes = adapter
                    .read_file(&key)
                    .await?
                    .ok_or_else(|| AppError::Io(format!("远端缺少 manifest 声明的文件: {}", key)))?;
                let plain = if remote_manifest.as_ref().is_some_and(|m| m.encrypted) {
                    let k = key_opt.as_ref().ok_or_else(|| {
                        AppError::Validation("远端数据已加密，需要主密码解密".to_string())
                    })?;
                    decrypt_bytes(k, &raw_bytes)?
                } else {
                    raw_bytes
                };
                let rval: Value = serde_json::from_slice(&plain)?;
                downloaded_count += 1;
                if rmeta.deleted_at.is_some() {
                    deleted_count += 1;
                }
                new_manifest_entities.insert(key.clone(), rmeta.clone());
                merged_values.insert(key, (entity_type, rval, rmeta.updated_at, rmeta.deleted_at));
            }

            // Both exist -> compare SHA-256 hash
            (Some((etype, eid, label, lval, lts, ldel)), Some(rmeta)) => {
                // Brand-new uninitialized local DB should adopt remote meta directly
                if etype == "meta" && *lts == 0 && local_base_raw.is_empty() {
                    let raw_bytes = adapter
                        .read_file(&key)
                        .await?
                        .ok_or_else(|| AppError::Io(format!("远端缺少文件: {}", key)))?;
                    let remote_plain = if remote_manifest.as_ref().is_some_and(|m| m.encrypted) {
                        let k = key_opt.as_ref().ok_or_else(|| {
                            AppError::Validation("远端数据已加密，需要主密码解密".to_string())
                        })?;
                        decrypt_bytes(k, &raw_bytes)?
                    } else {
                        raw_bytes
                    };
                    let rval: Value = serde_json::from_slice(&remote_plain)?;
                    downloaded_count += 1;
                    new_manifest_entities.insert(key.clone(), rmeta.clone());
                    merged_values.insert(key, (etype.clone(), rval, rmeta.updated_at, rmeta.deleted_at));
                    continue;
                }

                let local_plain = canonical_json_bytes(lval)?;
                let local_sha = sha256_hex(&local_plain);

                if local_sha == rmeta.sha256 {
                    // Identical content -> no transfer needed
                    new_manifest_entities.insert(key.clone(), rmeta.clone());
                    merged_values.insert(key, (etype.clone(), lval.clone(), *lts, *ldel));
                    continue;
                }

                // Content differs -> download remote and run 3-way field merge
                let raw_bytes = adapter
                    .read_file(&key)
                    .await?
                    .ok_or_else(|| AppError::Io(format!("远端缺少文件: {}", key)))?;
                let remote_plain = if remote_manifest.as_ref().is_some_and(|m| m.encrypted) {
                    let k = key_opt.as_ref().ok_or_else(|| {
                        AppError::Validation("远端数据已加密，需要主密码解密".to_string())
                    })?;
                    decrypt_bytes(k, &raw_bytes)?
                } else {
                    raw_bytes
                };
                let rval: Value = serde_json::from_slice(&remote_plain)?;
                let resolved_label = if label.is_empty() {
                    entity_label_from_value(etype, &rval, eid)
                } else {
                    label.clone()
                };

                let outcome = merge_json_entity(
                    etype,
                    eid,
                    &resolved_label,
                    base_val.as_ref(),
                    lval,
                    &rval,
                    resolutions,
                );
                if !outcome.conflicts.is_empty() {
                    all_conflicts.extend(outcome.conflicts);
                    continue;
                }

                let merged_plain = canonical_json_bytes(&outcome.merged)?;
                let merged_sha = sha256_hex(&merged_plain);
                let m_ts = outcome
                    .merged
                    .get("updatedAt")
                    .and_then(Value::as_i64)
                    .unwrap_or((*lts).max(rmeta.updated_at));
                let m_del = outcome.merged.get("deletedAt").and_then(Value::as_i64);

                if outcome.changed_vs_local {
                    downloaded_count += 1;
                }

                if merged_sha != rmeta.sha256 {
                    let wire = if let Some(ref k) = key_opt {
                        encrypt_bytes(k, &merged_plain)?
                    } else {
                        merged_plain.clone()
                    };
                    new_manifest_entities.insert(
                        key.clone(),
                        ManifestEntry {
                            sha256: merged_sha,
                            updated_at: m_ts,
                            deleted_at: m_del,
                            size_bytes: wire.len(),
                        },
                    );
                    uploads.push(BatchFile {
                        path: key.clone(),
                        content: wire,
                    });
                    uploaded_count += 1;
                } else {
                    new_manifest_entities.insert(key.clone(), rmeta.clone());
                }

                merged_values.insert(key, (etype.clone(), outcome.merged, m_ts, m_del));
            }

            (None, None) => {}
        }
    }

    // Halt cleanly without mutating local or remote state if unresolved conflicts exist
    if !all_conflicts.is_empty() {
        return Ok(SyncRunResult {
            status: "conflict".to_string(),
            uploaded_count: 0,
            downloaded_count: 0,
            deleted_count: 0,
            commit_summary: format!("检测到 {} 处字段冲突，请手动选择保留版本", all_conflicts.len()),
            conflicts: all_conflicts,
            last_synced_at: now_us,
        });
    }

    // Reconstruct merged FullSyncSnapshot
    let mut meta = local_snapshot.meta.clone();
    let mut persons: Vec<Person> = Vec::new();
    let mut families: Vec<Family> = Vec::new();
    let mut family_children: Vec<FamilyChild> = Vec::new();
    let mut events: Vec<LifeEvent> = Vec::new();
    let mut media_assets: Vec<MediaAsset> = Vec::new();
    let mut new_base_map: BTreeMap<String, (String, String, i64, Option<i64>)> = BTreeMap::new();

    for (key, (etype, val, ts, del)) in &merged_values {
        let json_str = serde_json::to_string(val)?;
        new_base_map.insert(key.clone(), (etype.clone(), json_str, *ts, *del));
        match etype.as_str() {
            "meta" => meta = serde_json::from_value(val.clone())?,
            "person" => persons.push(serde_json::from_value(val.clone())?),
            "family" => families.push(serde_json::from_value(val.clone())?),
            "family_child" => family_children.push(serde_json::from_value(val.clone())?),
            "event" => events.push(serde_json::from_value(val.clone())?),
            "media_asset" => media_assets.push(serde_json::from_value(val.clone())?),
            _ => {}
        }
    }

    // Sync content-addressed binary assets under assets/<sha256>.<ext>
    let mut assets_uploaded = 0usize;
    let mut assets_downloaded = 0usize;
    let mut local_media_seen: HashMap<String, String> = HashMap::new();
    for m in &media_assets {
        let ext = asset_ext(&m.filename);
        let rel = format!("assets/{}.{}", m.sha256, ext);
        local_media_seen.insert(rel.clone(), m.sha256.clone());
        let local_path = db.assets_dir().join(format!("{}.{}", m.sha256, ext));
        if local_path.exists() {
            // Upload if missing on remote
            let exists_remote = adapter.read_file(&rel).await?.is_some();
            if !exists_remote {
                let bytes = fs::read(&local_path)?;
                let wire = if let Some(ref k) = key_opt {
                    encrypt_bytes(k, &bytes)?
                } else {
                    bytes
                };
                uploads.push(BatchFile {
                    path: rel,
                    content: wire,
                });
                assets_uploaded += 1;
            }
        } else if let Some(remote_bytes) = adapter.read_file(&rel).await? {
            let plain = if remote_manifest.as_ref().is_some_and(|m| m.encrypted) {
                let k = key_opt.as_ref().ok_or_else(|| {
                    AppError::Validation("远端媒体文件已加密，需要主密码解密".to_string())
                })?;
                decrypt_bytes(k, &remote_bytes)?
            } else {
                remote_bytes
            };
            fs::create_dir_all(db.assets_dir())?;
            fs::write(&local_path, &plain)?;
            assets_downloaded += 1;
        }
    }

    // Persist merged state + base snapshot locally
    let merged_snapshot = FullSyncSnapshot {
        meta,
        persons,
        families,
        family_children,
        events,
        media_assets,
    };
    db.apply_merged_sync_state(&merged_snapshot, &new_base_map)?;

    // Upload changed entities + updated manifest.json
    let commit_summary = if uploads.is_empty() && downloaded_count == 0 && assets_downloaded == 0 {
        "已是最新状态，无需传输".to_string()
    } else {
        let manifest_changed = !uploads.is_empty()
            || remote_manifest
                .as_ref()
                .is_none_or(|rm| rm.encrypted != use_encryption || rm.entities != new_manifest_entities);
        let msg = format!(
            "sync(rootloom): ↑{} ↓{} 实体, ↑{} ↓{} 媒体{}",
            uploaded_count,
            downloaded_count,
            assets_uploaded,
            assets_downloaded,
            if use_encryption { " [E2EE]" } else { "" }
        );
        if manifest_changed {
            let manifest = SyncManifest {
                schema_version: 1,
                device_id: db.device_id().to_string(),
                updated_at: now_us,
                encrypted: use_encryption,
                kdf_salt_b64: salt_b64,
                entities: new_manifest_entities,
            };
            let manifest_bytes = serde_json::to_vec_pretty(&manifest)?;
            uploads.push(BatchFile {
                path: MANIFEST_PATH.to_string(),
                content: manifest_bytes,
            });
            let res = adapter.write_batch(uploads, Vec::new(), &msg).await?;
            res.commit_summary
        } else {
            msg
        }
    };

    db.mark_oplog_synced(sync_start_oplog_seq)?;

    Ok(SyncRunResult {
        status: "synced".to_string(),
        uploaded_count: uploaded_count + assets_uploaded,
        downloaded_count: downloaded_count + assets_downloaded,
        deleted_count,
        commit_summary,
        conflicts: Vec::new(),
        last_synced_at: now_us,
    })
}
