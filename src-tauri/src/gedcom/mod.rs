pub mod parser;
pub mod serializer;

use std::fs::File;
use std::io::{Read, Write};
use std::path::{Component, Path};

use rusqlite::params;
use serde::Serialize;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::db::repository::{
    insert_event_tx, insert_family_tx, insert_person_tx, upsert_family_child_tx,
};
use crate::db::Database;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub persons_imported: usize,
    pub families_imported: usize,
    pub events_imported: usize,
    pub media_imported: usize,
    pub format: String,
}

fn is_safe_zip_path(name: &str) -> bool {
    let path = Path::new(name);
    if path.is_absolute() {
        return false;
    }
    path.components()
        .all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
}

fn media_ext(filename: &str) -> String {
    Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .filter(|s| !s.is_empty() && s.len() <= 10 && s.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_else(|| "bin".to_string())
}

fn mime_from_ext(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

pub fn import_gedcom_into_db(
    db: &Database,
    text: &str,
    replace_existing: bool,
) -> AppResult<ImportSummary> {
    let ts = db.next_timestamp_us();
    let parsed = parser::parse_gedcom(text, db.device_id(), ts)?;

    let conn = db
        .conn
        .lock()
        .map_err(|_| AppError::Internal("数据库锁已损坏".to_string()))?;
    let tx = conn.unchecked_transaction()?;

    if replace_existing {
        tx.execute_batch(
            "DELETE FROM persons_fts;
             DELETE FROM events;
             DELETE FROM family_children;
             DELETE FROM families;
             DELETE FROM persons;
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
                parsed.meta.family_name,
                parsed.meta.hall_name,
                parsed.meta.ancestral_home,
                parsed.meta.generation_poem,
                parsed.meta.generation_offset,
                parsed.meta.notes,
                ts,
                db.device_id(),
            ],
        )?;
    }

    for p in &parsed.persons {
        insert_person_tx(&tx, p, true)?;
    }
    for f in &parsed.families {
        insert_family_tx(&tx, f, true)?;
    }
    for fc in &parsed.family_children {
        upsert_family_child_tx(&tx, fc, true)?;
    }
    for ev in &parsed.events {
        insert_event_tx(&tx, ev, true)?;
    }

    if replace_existing {
        if let Some(first) = parsed.persons.first() {
            tx.execute(
                "INSERT OR REPLACE INTO vault_state (key, value) VALUES ('suggested_focal_id', ?1)",
                [&first.id],
            )?;
        }
    }

    tx.commit()?;

    Ok(ImportSummary {
        persons_imported: parsed.persons.len(),
        families_imported: parsed.families.len(),
        events_imported: parsed.events.len(),
        media_imported: 0,
        format: format!("GEDCOM {}", parsed.version),
    })
}

pub fn export_gdz_to_path(db: &Database, dest_path: &Path) -> AppResult<ImportSummary> {
    let graph = db.load_graph()?;
    let ged_text = serializer::export_gedcom(&graph);

    let file = File::create(dest_path)?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    zip.start_file("gedcom.ged", opts)
        .map_err(|e| AppError::Io(e.to_string()))?;
    zip.write_all(ged_text.as_bytes())?;

    let mut media_count = 0usize;
    for m in &graph.media_assets {
        let ext = media_ext(&m.filename);
        let rel = format!("assets/{}.{}", m.sha256, ext);
        let disk_path = db.assets_dir().join(format!("{}.{}", m.sha256, ext));
        if disk_path.exists() {
            let bytes = std::fs::read(&disk_path)?;
            zip.start_file(rel, opts)
                .map_err(|e| AppError::Io(e.to_string()))?;
            zip.write_all(&bytes)?;
            media_count += 1;
        }
    }

    zip.finish().map_err(|e| AppError::Io(e.to_string()))?;

    Ok(ImportSummary {
        persons_imported: graph.persons.len(),
        families_imported: graph.families.len(),
        events_imported: graph.events.len(),
        media_imported: media_count,
        format: "GDZ (GEDCOM 7.0)".to_string(),
    })
}

pub fn import_gdz_from_path(
    db: &Database,
    src_path: &Path,
    replace_existing: bool,
) -> AppResult<ImportSummary> {
    let file = File::open(src_path)?;
    let mut archive =
        ZipArchive::new(file).map_err(|e| AppError::Validation(format!("无效的 GDZ 压缩包: {}", e)))?;

    let mut ged_text: Option<String> = None;
    let mut media_files: Vec<(String, Vec<u8>)> = Vec::new();

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| AppError::Validation(format!("读取压缩包条目失败: {}", e)))?;
        let name = entry.name().to_string();
        if !is_safe_zip_path(&name) {
            return Err(AppError::Validation(format!("检测到不安全的压缩包路径: {}", name)));
        }
        if entry.is_dir() {
            continue;
        }

        if name == "gedcom.ged" || (ged_text.is_none() && name.to_lowercase().ends_with(".ged")) {
            let mut buf = String::new();
            entry.read_to_string(&mut buf)?;
            ged_text = Some(buf);
        } else if name.starts_with("assets/") {
            let mut buf = Vec::new();
            entry.read_to_end(&mut buf)?;
            let filename = Path::new(&name)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("asset.bin")
                .to_string();
            media_files.push((filename, buf));
        }
    }

    let ged = ged_text
        .ok_or_else(|| AppError::Validation("GDZ 压缩包中未找到 .ged 文件".to_string()))?;

    let mut summary = import_gedcom_into_db(db, &ged, replace_existing)?;
    let mut media_imported = 0usize;
    for (filename, bytes) in media_files {
        let ext = media_ext(&filename);
        let mime = mime_from_ext(&ext);
        db.store_media_bytes(&filename, mime, &bytes, None, Vec::new(), Vec::new())?;
        media_imported += 1;
    }
    summary.media_imported = media_imported;
    summary.format = "GDZ (GEDCOM 7.0)".to_string();
    Ok(summary)
}
