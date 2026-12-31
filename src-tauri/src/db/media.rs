use std::collections::HashSet;
use std::fs;
use std::path::Path;

use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};

use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::MediaAsset;

pub(crate) const AVATAR_MAX_BYTES: u64 = 2 * 1024 * 1024;
pub(crate) const LIFE_PHOTO_MAX_BYTES: u64 = 5 * 1024 * 1024;
pub const MAX_LIFE_PHOTOS: usize = 5;
const ALLOWED_IMAGE_MIMES: [&str; 4] = ["image/png", "image/jpeg", "image/webp", "image/gif"];

fn safe_extension(filename: &str) -> String {
    Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .filter(|s| !s.is_empty() && s.len() <= 10 && s.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_else(|| "bin".to_string())
}

fn detect_image_type(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("image/png", "png"))
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(("image/jpeg", "jpg"))
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some(("image/gif", "gif"))
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(("image/webp", "webp"))
    } else {
        None
    }
}

pub(crate) fn validate_image_bytes(bytes: &[u8]) -> AppResult<(&'static str, &'static str)> {
    detect_image_type(bytes).ok_or_else(|| {
        AppError::Validation(
            "不支持的图片格式：仅支持 PNG、JPEG、WebP、GIF（不允许 SVG）".to_string(),
        )
    })
}

/// Validate size and magic bytes, then read an image file from `path`.
pub(crate) fn read_image_file(
    path: &Path,
    max_bytes: u64,
) -> AppResult<(Vec<u8>, String, String)> {
    let metadata = fs::metadata(path)
        .map_err(|e| AppError::Validation(format!("无法读取图片文件: {}", e)))?;
    let max_mb = max_bytes / (1024 * 1024);
    let too_large = || AppError::Validation(format!("图片文件过大，最大支持 {} MB", max_mb));
    if metadata.len() > max_bytes {
        return Err(too_large());
    }
    let bytes = fs::read(path)?;
    if bytes.len() as u64 > max_bytes {
        return Err(too_large());
    }
    let (mime, ext) = validate_image_bytes(&bytes)?;
    let original = path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("image");
    let stem = Path::new(original)
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("image");
    let filename = format!("{}.{}", stem, ext);
    Ok((bytes, filename, mime.to_string()))
}

/// Validate size and magic bytes, then read an avatar image from `path`.
pub(crate) fn read_avatar_file(path: &Path) -> AppResult<(Vec<u8>, String, String)> {
    read_image_file(path, AVATAR_MAX_BYTES)
}

/// Validate size and magic bytes, then read a life photo from `path`.
pub(crate) fn read_life_photo_file(path: &Path) -> AppResult<(Vec<u8>, String, String)> {
    read_image_file(path, LIFE_PHOTO_MAX_BYTES)
}

fn merge_ids(mut existing: Vec<String>, additions: Vec<String>) -> Vec<String> {
    let mut seen: HashSet<String> = existing.iter().cloned().collect();
    for id in additions {
        if seen.insert(id.clone()) {
            existing.push(id);
        }
    }
    existing
}

fn load_media_asset(conn: &Connection, sha256: &str) -> AppResult<Option<MediaAsset>> {
    let asset = conn
        .query_row(
            "SELECT sha256, filename, mime_type, size_bytes, caption,
                    linked_person_ids, linked_event_ids, updated_at, device_id
             FROM media_assets WHERE sha256 = ?1",
            [sha256],
            |row| {
                let p_raw: String = row.get(5)?;
                let e_raw: String = row.get(6)?;
                Ok(MediaAsset {
                    sha256: row.get(0)?,
                    filename: row.get(1)?,
                    mime_type: row.get(2)?,
                    size_bytes: row.get(3)?,
                    caption: row.get(4)?,
                    linked_person_ids: serde_json::from_str(&p_raw).unwrap_or_default(),
                    linked_event_ids: serde_json::from_str(&e_raw).unwrap_or_default(),
                    updated_at: row.get(7)?,
                    device_id: row.get(8)?,
                })
            },
        )
        .optional()?;
    Ok(asset)
}

pub(crate) fn store_media_bytes_tx(
    conn: &Connection,
    assets_dir: &Path,
    device_id: &str,
    ts: i64,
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

    if let Some(mut existing) = load_media_asset(conn, &sha256)? {
        let ext = safe_extension(&existing.filename);
        fs::create_dir_all(assets_dir)?;
        let file_path = assets_dir.join(format!("{}.{}", sha256, ext));
        if !file_path.exists() {
            fs::write(&file_path, bytes)?;
        }

        let merged_persons = merge_ids(existing.linked_person_ids.clone(), linked_person_ids);
        let merged_events = merge_ids(existing.linked_event_ids.clone(), linked_event_ids);
        let merged_caption = caption.or_else(|| existing.caption.clone());
        let changed = merged_persons != existing.linked_person_ids
            || merged_events != existing.linked_event_ids
            || merged_caption != existing.caption;
        if !changed {
            return Ok(existing);
        }

        existing.linked_person_ids = merged_persons;
        existing.linked_event_ids = merged_events;
        existing.caption = merged_caption;
        existing.updated_at = ts;
        existing.device_id = device_id.to_string();

        conn.execute(
            "UPDATE media_assets SET
                caption = ?1, linked_person_ids = ?2, linked_event_ids = ?3,
                updated_at = ?4, device_id = ?5
             WHERE sha256 = ?6",
            params![
                existing.caption,
                serde_json::to_string(&existing.linked_person_ids)?,
                serde_json::to_string(&existing.linked_event_ids)?,
                existing.updated_at,
                existing.device_id,
                existing.sha256,
            ],
        )?;
        conn.execute(
            "INSERT INTO _sync_oplog (entity_type, entity_id, operation, changed_fields, timestamp_us, device_id, synced)
             VALUES ('media_asset', ?1, 'update', ?2, ?3, ?4, 0)",
            params![
                existing.sha256,
                serde_json::to_string(&vec!["caption", "linkedPersonIds", "linkedEventIds"])?,
                ts,
                device_id,
            ],
        )?;
        return Ok(existing);
    }

    let ext = safe_extension(filename);
    fs::create_dir_all(assets_dir)?;
    let file_path = assets_dir.join(format!("{}.{}", sha256, ext));
    if !file_path.exists() {
        fs::write(&file_path, bytes)?;
    }

    let asset = MediaAsset {
        sha256: sha256.clone(),
        filename: filename.to_string(),
        mime_type: mime_type.to_string(),
        size_bytes: bytes.len() as i64,
        caption,
        linked_person_ids,
        linked_event_ids,
        updated_at: ts,
        device_id: device_id.to_string(),
    };

    conn.execute(
        "INSERT INTO media_assets (
            sha256, filename, mime_type, size_bytes, caption,
            linked_person_ids, linked_event_ids, updated_at, device_id
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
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
    conn.execute(
        "INSERT INTO _sync_oplog (entity_type, entity_id, operation, changed_fields, timestamp_us, device_id, synced)
         VALUES ('media_asset', ?1, 'create', ?2, ?3, ?4, 0)",
        params![
            asset.sha256,
            serde_json::to_string(&vec!["sha256", "filename", "mimeType", "caption"])?,
            ts,
            device_id,
        ],
    )?;

    Ok(asset)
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
        let ts = self.next_timestamp_us();
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Internal("数据库锁已损坏".to_string()))?;
        let tx = conn.unchecked_transaction()?;
        let asset = store_media_bytes_tx(
            &tx,
            &self.assets_dir(),
            &self.device_id,
            ts,
            filename,
            mime_type,
            bytes,
            caption,
            linked_person_ids,
            linked_event_ids,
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

    pub fn get_media_data_url(&self, sha256: &str) -> AppResult<String> {
        if sha256.len() != 64 || !sha256.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(AppError::Validation("无效的 SHA-256 哈希".to_string()));
        }
        let (filename, mime_type): (String, String) = {
            let conn = self
                .conn
                .lock()
                .map_err(|_| AppError::Internal("数据库锁已损坏".to_string()))?;
            conn.query_row(
                "SELECT filename, mime_type FROM media_assets WHERE sha256 = ?1",
                [sha256],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("媒体资源不存在: {}", sha256)))?
        };
        if !ALLOWED_IMAGE_MIMES.contains(&mime_type.as_str()) {
            return Err(AppError::Validation(format!(
                "不支持的媒体类型: {}",
                mime_type
            )));
        }
        let ext = safe_extension(&filename);
        let path = self.assets_dir().join(format!("{}.{}", sha256, ext));
        if !path.exists() {
            return Err(AppError::NotFound(format!("媒体文件不存在: {}", sha256)));
        }
        let bytes = fs::read(path)?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(format!("data:{};base64,{}", mime_type, b64))
    }

    pub fn preview_avatar_file(file_path: &Path) -> AppResult<String> {
        let (bytes, _filename, mime_type) = read_avatar_file(file_path)?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(format!("data:{};base64,{}", mime_type, b64))
    }

    pub fn preview_image_file(file_path: &Path) -> AppResult<String> {
        let (bytes, _filename, mime_type) = read_image_file(file_path, LIFE_PHOTO_MAX_BYTES)?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(format!("data:{};base64,{}", mime_type, b64))
    }
}
