pub mod parser;
pub mod serializer;

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Component, Path};

use rusqlite::params;
use serde::Serialize;
use sha2::{Digest, Sha256};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::db::media::MAX_LIFE_PHOTOS;
use crate::db::repository::{
    insert_event_tx, insert_family_tx, insert_person_tx, upsert_family_child_tx,
};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::gedcom::parser::ParsedGedcom;
use crate::models::Person;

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

fn normalize_zip_path(name: &str) -> String {
    let replaced = name.replace('\\', "/");
    let mut parts: Vec<&str> = Vec::new();
    for comp in replaced.split('/') {
        match comp {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

fn hash_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn is_valid_sha256(s: &str) -> bool {
    s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit())
}

fn asset_sha_from_file(file: &str) -> Option<String> {
    let norm = normalize_zip_path(file.trim());
    let rest = norm.strip_prefix("assets/")?;
    let stem = rest.split('.').next()?;
    if rest.len() > stem.len() && is_valid_sha256(stem) {
        Some(stem.to_ascii_lowercase())
    } else {
        None
    }
}

fn dedup_strings(items: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for item in items {
        if !out.contains(&item) {
            out.push(item);
        }
    }
    out
}

fn resolve_person_media(
    persons: &mut [Person],
    links: &[parser::ParsedPersonMediaLink],
    xref_to_sha: &HashMap<String, String>,
) {
    for person in persons.iter_mut() {
        let mut life: Vec<(usize, usize, String)> = Vec::new();
        for (seq, link) in links
            .iter()
            .filter(|l| l.person_id == person.id)
            .enumerate()
        {
            let Some(sha) = xref_to_sha.get(&link.xref) else {
                continue;
            };
            let role = link
                .role
                .as_deref()
                .map(|r| r.to_ascii_lowercase())
                .unwrap_or_default();
            match role.as_str() {
                "avatar" => person.avatar_asset_hash = Some(sha.clone()),
                "life_photo" => {
                    life.push((link.order.unwrap_or(seq), seq, sha.clone()));
                }
                _ => {}
            }
        }
        if !life.is_empty() {
            life.sort_by_key(|(order, seq, _)| (*order, *seq));
            let hashes: Vec<String> = life.into_iter().map(|(_, _, sha)| sha).collect();
            let mut deduped = dedup_strings(hashes);
            deduped.truncate(MAX_LIFE_PHOTOS);
            person.life_photo_hashes = deduped;
        }
    }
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
    let mut parsed = parser::parse_gedcom(text, db.device_id(), ts)?;

    let mut xref_to_sha: HashMap<String, String> = HashMap::new();
    for r in &parsed.media_refs {
        let sha = asset_sha_from_file(&r.file).or_else(|| {
            r.sha256
                .as_deref()
                .filter(|s| is_valid_sha256(s))
                .map(|s| s.to_ascii_lowercase())
        });
        if let Some(sha) = sha {
            xref_to_sha.insert(r.xref.clone(), sha);
        }
    }
    resolve_person_media(&mut parsed.persons, &parsed.person_media_links, &xref_to_sha);

    persist_parsed_gedcom(db, &parsed, replace_existing, ts)?;

    Ok(ImportSummary {
        persons_imported: parsed.persons.len(),
        families_imported: parsed.families.len(),
        events_imported: parsed.events.len(),
        media_imported: 0,
        format: format!("GEDCOM {}", parsed.version),
    })
}

fn persist_parsed_gedcom(
    db: &Database,
    parsed: &ParsedGedcom,
    replace_existing: bool,
    ts: i64,
) -> AppResult<()> {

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
                parsed.meta.family_name.as_str(),
                parsed.meta.hall_name.as_str(),
                parsed.meta.ancestral_home.as_str(),
                parsed.meta.generation_poem.as_str(),
                parsed.meta.generation_offset,
                parsed.meta.notes.as_str(),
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
    Ok(())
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
    let mut media_files: Vec<(String, String, Vec<u8>)> = Vec::new();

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

        let normalized = normalize_zip_path(&name);
        if normalized == "gedcom.ged"
            || (ged_text.is_none() && normalized.to_lowercase().ends_with(".ged"))
        {
            let mut buf = String::new();
            entry.read_to_string(&mut buf)?;
            ged_text = Some(buf);
        } else {
            let mut buf = Vec::new();
            entry.read_to_end(&mut buf)?;
            let filename = Path::new(&normalized)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("asset.bin")
                .to_string();
            media_files.push((normalized, filename, buf));
        }
    }

    let ged = ged_text
        .ok_or_else(|| AppError::Validation("GDZ 压缩包中未找到 .ged 文件".to_string()))?;

    let ts = db.next_timestamp_us();
    let mut parsed = parser::parse_gedcom(&ged, db.device_id(), ts)?;

    let mut path_to_sha: HashMap<String, String> = HashMap::new();
    let mut entry_shas: Vec<String> = Vec::with_capacity(media_files.len());
    for (norm, _filename, bytes) in &media_files {
        let sha = hash_bytes(bytes);
        path_to_sha.insert(norm.clone(), sha.clone());
        entry_shas.push(sha);
    }

    let mut xref_to_sha: HashMap<String, String> = HashMap::new();
    for r in &parsed.media_refs {
        let norm = normalize_zip_path(r.file.trim());
        let sha = path_to_sha.get(&norm).cloned().or_else(|| {
            r.sha256
                .as_deref()
                .filter(|s| is_valid_sha256(s))
                .map(|s| s.to_ascii_lowercase())
        });
        if let Some(sha) = sha {
            xref_to_sha.insert(r.xref.clone(), sha);
        }
    }

    resolve_person_media(&mut parsed.persons, &parsed.person_media_links, &xref_to_sha);

    let mut linked_by_sha: HashMap<String, Vec<String>> = HashMap::new();
    for p in &parsed.persons {
        if let Some(ref hash) = p.avatar_asset_hash {
            linked_by_sha
                .entry(hash.clone())
                .or_default()
                .push(p.id.clone());
        }
        for hash in &p.life_photo_hashes {
            linked_by_sha
                .entry(hash.clone())
                .or_default()
                .push(p.id.clone());
        }
    }
    for ids in linked_by_sha.values_mut() {
        *ids = dedup_strings(std::mem::take(ids));
    }

    let mut media_imported = 0usize;
    for ((_norm, filename, bytes), sha) in media_files.iter().zip(entry_shas.iter()) {
        let ext = media_ext(&filename);
        let mime = mime_from_ext(&ext);
        let linked = linked_by_sha.get(sha).cloned().unwrap_or_default();
        db.store_media_bytes(&filename, mime, bytes, None, linked, Vec::new())?;
        media_imported += 1;
    }

    let summary = ImportSummary {
        persons_imported: parsed.persons.len(),
        families_imported: parsed.families.len(),
        events_imported: parsed.events.len(),
        media_imported,
        format: "GDZ (GEDCOM 7.0)".to_string(),
    };
    persist_parsed_gedcom(db, &parsed, replace_existing, ts)?;
    Ok(summary)
}
