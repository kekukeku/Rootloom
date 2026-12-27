use std::fs;
use std::path::Path;

use rusqlite::params;
use sha2::{Digest, Sha256};

use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::MediaAsset;

fn safe_extension(filename: &str) -> String {
    Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .filter(|s| !s.is_empty() && s.len() <= 10 && s.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_else(|| "bin".to_string())
}

impl Database {
    pub fn store_media_bytes(
        &self,
        filename: &str,
        mime_type: &str,
        bytes: &[u8],
        caption: Option<String>,
        linked_person_ids: Vec<String>,
        linked_event_ids: Vec<String>,
    ) -> AppResult<MediaAsset> {
        let mut hasher = Sha256::new();
        hasher.update(bytes);
        let sha256 = hex::encode(hasher.finalize());
        let ext = safe_extension(filename);

        let assets_dir = self.assets_dir();
        fs::create_dir_all(&assets_dir)?;
        let file_path = assets_dir.join(format!("{}.{}", sha256, ext));
        if !file_path.exists() {
            fs::write(&file_path, bytes)?;
        }

        let ts = self.next_timestamp_us();
        let asset = MediaAsset {
            sha256: sha256.clone(),
            filename: filename.to_string(),
            mime_type: mime_type.to_string(),
            size_bytes: bytes.len() as i64,
            caption,
            linked_person_ids,
            linked_event_ids,
            updated_at: ts,
            device_id: self.device_id.clone(),
        };

        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Internal("数据库锁已损坏".to_string()))?;
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "INSERT INTO media_assets (
                sha256, filename, mime_type, size_bytes, caption,
                linked_person_ids, linked_event_ids, updated_at, device_id
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(sha256) DO UPDATE SET
                caption = COALESCE(excluded.caption, media_assets.caption),
                linked_person_ids = excluded.linked_person_ids,
                linked_event_ids = excluded.linked_event_ids,
                updated_at = excluded.updated_at,
                device_id = excluded.device_id",
            params![
                asset.sha256,
                asset.filename,
                asset.mime_type,
                asset.size_bytes,
                asset.caption,
                serde_json::to_string(&asset.linked_person_ids)?,
                serde_json::to_string(&asset.linked_event_ids)?,
                asset.updated_at,
                asset.device_id,
            ],
        )?;
        tx.execute(
            "INSERT INTO _sync_oplog (entity_type, entity_id, operation, changed_fields, timestamp_us, device_id, synced)
             VALUES ('media_asset', ?1, 'create', ?2, ?3, ?4, 0)",
            params![
                asset.sha256,
                serde_json::to_string(&vec!["sha256", "filename", "mimeType", "caption"])?,
                ts,
                self.device_id,
            ],
        )?;
        tx.commit()?;

        Ok(asset)
    }

    pub fn read_media_bytes(&self, sha256: &str) -> AppResult<Vec<u8>> {
        if sha256.len() != 64 || !sha256.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(AppError::Validation("无效的 SHA-256 哈希".to_string()));
        }

        let filename: String = {
            let conn = self
                .conn
                .lock()
                .map_err(|_| AppError::Internal("数据库锁已损坏".to_string()))?;
            conn.query_row(
                "SELECT filename FROM media_assets WHERE sha256 = ?1",
                [sha256],
                |row| row.get(0),
            )?
        };

        let ext = safe_extension(&filename);
        let path = self.assets_dir().join(format!("{}.{}", sha256, ext));
        if !path.exists() {
            return Err(AppError::NotFound(format!("媒体文件不存在: {}", sha256)));
        }
        Ok(fs::read(path)?)
    }
}
