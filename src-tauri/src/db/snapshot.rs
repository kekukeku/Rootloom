use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path};

use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::db::repository::{
    insert_event_tx, insert_family_tx, insert_person_tx, upsert_family_child_tx,
};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{Family, FamilyChild, GenealogyMeta, LifeEvent, MediaAsset, Person};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotManifest {
    pub schema_version: u32,
    pub app_version: String,
    pub exported_at: String,
    pub family_name: String,
    pub hall_name: String,
    pub data_sha256: String,
    pub person_count: usize,
    pub family_count: usize,
    pub event_count: usize,
    pub media_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    pub path: String,
    pub person_count: usize,
    pub family_count: usize,
    pub event_count: usize,
    pub media_count: usize,
    pub size_bytes: u64,
}

fn is_safe_entry(name: &str) -> bool {
    let p = Path::new(name);
    if p.is_absolute() {
        return false;
    }
    p.components()
        .all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
}

fn compute_data_hash(parts: &[&[u8]]) -> String {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update(part);
        hasher.update(b"\n--rl-sep--\n");
    }
    hex::encode(hasher.finalize())
}

fn asset_ext(filename: &str) -> String {
    Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .filter(|s| !s.is_empty() && s.len() <= 10 && s.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_else(|| "bin".to_string())
}

impl Database {
    pub fn export_snapshot_zip(&self, dest_path: &Path) -> AppResult<BackupSummary> {
        let graph = self.load_graph()?;

        let meta_json = serde_json::to_vec_pretty(&graph.meta)?;
        let persons_json = serde_json::to_vec_pretty(&graph.persons)?;
        let families_json = serde_json::to_vec_pretty(&graph.families)?;
        let fc_json = serde_json::to_vec_pretty(&graph.family_children)?;
        let events_json = serde_json::to_vec_pretty(&graph.events)?;
        let media_json = serde_json::to_vec_pretty(&graph.media_assets)?;

        let data_sha256 = compute_data_hash(&[
            &meta_json,
            &persons_json,
            &families_json,
            &fc_json,
            &events_json,
            &media_json,
        ]);

        let manifest = SnapshotManifest {
            schema_version: 1,
            app_version: "0.1.0".to_string(),
            exported_at: Utc::now().to_rfc3339(),
            family_name: graph.meta.family_name.clone(),
            hall_name: graph.meta.hall_name.clone(),
            data_sha256,
            person_count: graph.persons.len(),
            family_count: graph.families.len(),
            event_count: graph.events.len(),
            media_count: graph.media_assets.len(),
        };
        let manifest_json = serde_json::to_vec_pretty(&manifest)?;

        let file = File::create(dest_path)?;
        let mut zip = ZipWriter::new(file);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        for (entry_name, bytes) in [
            ("snapshot_manifest.json", manifest_json.as_slice()),
            ("data/meta.json", meta_json.as_slice()),
            ("data/persons.json", persons_json.as_slice()),
            ("data/families.json", families_json.as_slice()),
            ("data/family_children.json", fc_json.as_slice()),
            ("data/events.json", events_json.as_slice()),
            ("data/media_assets.json", media_json.as_slice()),
        ] {
            zip.start_file(entry_name, opts)
                .map_err(|e| AppError::Io(e.to_string()))?;
            zip.write_all(bytes)?;
        }

        for m in &graph.media_assets {
            let ext = asset_ext(&m.filename);
            let disk_path = self.assets_dir().join(format!("{}.{}", m.sha256, ext));
            if disk_path.exists() {
                let bytes = fs::read(&disk_path)?;
                zip.start_file(format!("assets/{}.{}", m.sha256, ext), opts)
                    .map_err(|e| AppError::Io(e.to_string()))?;
                zip.write_all(&bytes)?;
            }
        }

        zip.finish().map_err(|e| AppError::Io(e.to_string()))?;
        let size_bytes = fs::metadata(dest_path)?.len();

        Ok(BackupSummary {
            path: dest_path.to_string_lossy().to_string(),
            person_count: graph.persons.len(),
            family_count: graph.families.len(),
            event_count: graph.events.len(),
            media_count: graph.media_assets.len(),
            size_bytes,
        })
    }

    pub fn restore_snapshot_zip(&self, src_path: &Path) -> AppResult<BackupSummary> {
        let size_bytes = fs::metadata(src_path)?.len();
        let file = File::open(src_path)?;
        let mut archive = ZipArchive::new(file)
            .map_err(|e| AppError::Validation(format!("无效的备份文件: {}", e)))?;

        // Validate all archive paths before extraction
        for i in 0..archive.len() {
            let entry = archive
                .by_index(i)
                .map_err(|e| AppError::Validation(format!("读取快照条目失败: {}", e)))?;
            if !is_safe_entry(entry.name()) {
                return Err(AppError::Validation(format!(
                    "快照包含不安全路径: {}",
                    entry.name()
                )));
            }
        }

        let mut read_entry = |name: &str| -> AppResult<Vec<u8>> {
            let mut entry = archive
                .by_name(name)
                .map_err(|_| AppError::Validation(format!("快照缺少必要文件: {}", name)))?;
            let mut buf = Vec::new();
            entry.read_to_end(&mut buf)?;
            Ok(buf)
        };

        let manifest_bytes = read_entry("snapshot_manifest.json")?;
        let manifest: SnapshotManifest = serde_json::from_slice(&manifest_bytes)?;

        let meta_bytes = read_entry("data/meta.json")?;
        let persons_bytes = read_entry("data/persons.json")?;
        let families_bytes = read_entry("data/families.json")?;
        let fc_bytes = read_entry("data/family_children.json")?;
        let events_bytes = read_entry("data/events.json")?;
        let media_bytes = read_entry("data/media_assets.json")?;

        let actual_hash = compute_data_hash(&[
            &meta_bytes,
            &persons_bytes,
            &families_bytes,
            &fc_bytes,
            &events_bytes,
            &media_bytes,
        ]);
        if actual_hash != manifest.data_sha256 {
            return Err(AppError::Validation(
                "快照 SHA-256 校验失败，文件可能已损坏或被篡改".to_string(),
            ));
        }

        let meta: GenealogyMeta = serde_json::from_slice(&meta_bytes)?;
        let persons: Vec<Person> = serde_json::from_slice(&persons_bytes)?;
        let families: Vec<Family> = serde_json::from_slice(&families_bytes)?;
        let family_children: Vec<FamilyChild> = serde_json::from_slice(&fc_bytes)?;
        let events: Vec<LifeEvent> = serde_json::from_slice(&events_bytes)?;
        let media_assets: Vec<MediaAsset> = serde_json::from_slice(&media_bytes)?;

        // Restore asset blobs
        fs::create_dir_all(self.assets_dir())?;
        for i in 0..archive.len() {
            let mut entry = archive
                .by_index(i)
                .map_err(|e| AppError::Validation(format!("读取资源失败: {}", e)))?;
            if entry.is_dir() {
                continue;
            }
            let name = entry.name().to_string();
            if name.starts_with("assets/") {
                if let Some(fname) = Path::new(&name).file_name() {
                    let mut buf = Vec::new();
                    entry.read_to_end(&mut buf)?;
                    fs::write(self.assets_dir().join(fname), &buf)?;
                }
            }
        }

        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Internal("数据库锁已损坏".to_string()))?;
        let tx = conn.unchecked_transaction()?;

        tx.execute_batch(
            "DELETE FROM persons_fts;
             DELETE FROM events;
             DELETE FROM family_children;
             DELETE FROM families;
             DELETE FROM persons;
             DELETE FROM media_assets;
             DELETE FROM genealogy_meta;
             DELETE FROM _sync_oplog;
             DELETE FROM vault_state WHERE key = 'suggested_focal_id';",
        )?;

        tx.execute(
            "INSERT INTO genealogy_meta (
                id, family_name, hall_name, ancestral_home, generation_poem,
                generation_offset, notes, updated_at, device_id
             ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                meta.family_name,
                meta.hall_name,
                meta.ancestral_home,
                meta.generation_poem,
                meta.generation_offset,
                meta.notes,
                meta.updated_at,
                meta.device_id,
            ],
        )?;

        for p in &persons {
            insert_person_tx(&tx, p, false)?;
        }
        for f in &families {
            insert_family_tx(&tx, f, false)?;
        }
        for fc in &family_children {
            upsert_family_child_tx(&tx, fc, false)?;
        }
        for ev in &events {
            insert_event_tx(&tx, ev, false)?;
        }
        for m in &media_assets {
            tx.execute(
                "INSERT INTO media_assets (
                    sha256, filename, mime_type, size_bytes, caption,
                    linked_person_ids, linked_event_ids, updated_at, device_id
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    m.sha256,
                    m.filename,
                    m.mime_type,
                    m.size_bytes,
                    m.caption,
                    serde_json::to_string(&m.linked_person_ids)?,
                    serde_json::to_string(&m.linked_event_ids)?,
                    m.updated_at,
                    m.device_id,
                ],
            )?;
        }

        if let Some(first) = persons.first() {
            tx.execute(
                "INSERT OR REPLACE INTO vault_state (key, value) VALUES ('suggested_focal_id', ?1)",
                [&first.id],
            )?;
        }

        tx.commit()?;

        Ok(BackupSummary {
            path: src_path.to_string_lossy().to_string(),
            person_count: persons.len(),
            family_count: families.len(),
            event_count: events.len(),
            media_count: media_assets.len(),
            size_bytes,
        })
    }
}
