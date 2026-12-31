use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::json;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::db::media::{
    read_avatar_file, read_life_photo_file, store_media_bytes_tx, MAX_LIFE_PHOTOS,
};
use crate::db::{build_fts_query, build_person_fts_text, generation_char_for, Database};
use crate::error::{AppError, AppResult};
use crate::models::{
    ChildRelationType, CreateEventInput, CreateFamilyInput, CreatePersonInput, Family,
    FamilyChild, FlexDate, Gender, GenealogyGraph, GenealogyMeta, LifeEvent, LinkChildInput,
    MediaAsset, Person, QuickRelationInput, QuickRelationKind, QuickRelationResult,
    SearchPersonResult, UnionType, UpdateEventInput, UpdateFamilyInput, UpdateMetaInput,
    UpdatePersonInput,
};

fn serialize_opt_date(d: &Option<FlexDate>) -> AppResult<Option<String>> {
    match d {
        Some(v) => Ok(Some(serde_json::to_string(v)?)),
        None => Ok(None),
    }
}

fn record_oplog(
    conn: &Connection,
    entity_type: &str,
    entity_id: &str,
    operation: &str,
    changed_fields: &[&str],
    timestamp_us: i64,
    device_id: &str,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO _sync_oplog (entity_type, entity_id, operation, changed_fields, timestamp_us, device_id, synced)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)",
        params![
            entity_type,
            entity_id,
            operation,
            serde_json::to_string(changed_fields)?,
            timestamp_us,
            device_id,
        ],
    )?;
    Ok(())
}

fn sync_person_fts(conn: &Connection, person: &Person) -> AppResult<()> {
    conn.execute("DELETE FROM persons_fts WHERE person_id = ?1", [&person.id])?;
    if person.deleted_at.is_none() {
        let fts_text = build_person_fts_text(person);
        conn.execute(
            "INSERT INTO persons_fts (person_id, search_text) VALUES (?1, ?2)",
            params![person.id, fts_text],
        )?;
    }
    Ok(())
}

fn row_to_person(row: &Row<'_>) -> rusqlite::Result<Person> {
    let gender_str: String = row.get("gender")?;
    let birth_raw: Option<String> = row.get("birth_date")?;
    let death_raw: Option<String> = row.get("death_date")?;
    let is_living_int: i64 = row.get("is_living")?;
    let custom_raw: String = row.get("custom_fields")?;
    let life_photo_raw: String = row.get("life_photo_hashes")?;

    let birth_date = birth_raw
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok());
    let death_date = death_raw
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok());
    let custom_fields = serde_json::from_str(&custom_raw).unwrap_or_else(|_| json!({}));
    let life_photo_hashes: Vec<String> =
        serde_json::from_str(&life_photo_raw).unwrap_or_default();

    Ok(Person {
        id: row.get("id")?,
        surname: row.get("surname")?,
        middle_name: row.get("middle_name")?,
        given_name: row.get("given_name")?,
        courtesy_name: row.get("courtesy_name")?,
        art_name: row.get("art_name")?,
        gender: Gender::from_db(&gender_str),
        generation_num: row.get("generation_num")?,
        generation_char: row.get("generation_char")?,
        branch_name: row.get("branch_name")?,
        birth_date,
        death_date,
        is_living: is_living_int != 0,
        birth_place: row.get("birth_place")?,
        burial_place: row.get("burial_place")?,
        avatar_asset_hash: row.get("avatar_asset_hash")?,
        life_photo_hashes,
        foreign_name1: row.get("foreign_name1")?,
        foreign_name2: row.get("foreign_name2")?,
        alias: row.get("alias")?,
        current_residence: row.get("current_residence")?,
        occupation: row.get("occupation")?,
        organization: row.get("organization")?,
        job_title: row.get("job_title")?,
        highest_education: row.get("highest_education")?,
        alma_mater: row.get("alma_mater")?,
        phone1: row.get("phone1")?,
        phone2: row.get("phone2")?,
        email1: row.get("email1")?,
        email2: row.get("email2")?,
        im_account1: row.get("im_account1")?,
        im_account2: row.get("im_account2")?,
        im_account3: row.get("im_account3")?,
        social_url1: row.get("social_url1")?,
        social_url2: row.get("social_url2")?,
        blood_type: row.get("blood_type")?,
        religion: row.get("religion")?,
        notes: row.get("notes")?,
        bio_markdown: row.get("bio_markdown")?,
        custom_fields,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
        device_id: row.get("device_id")?,
    })
}

fn row_to_family(row: &Row<'_>) -> rusqlite::Result<Family> {
    let union_str: String = row.get(3)?;
    let start_raw: Option<String> = row.get(4)?;
    let end_raw: Option<String> = row.get(5)?;
    Ok(Family {
        id: row.get(0)?,
        partner1_id: row.get(1)?,
        partner2_id: row.get(2)?,
        union_type: UnionType::from_db(&union_str),
        start_date: start_raw
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok()),
        end_date: end_raw
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok()),
        notes: row.get(6)?,
        updated_at: row.get(7)?,
        deleted_at: row.get(8)?,
        device_id: row.get(9)?,
    })
}

fn row_to_family_child(row: &Row<'_>) -> rusqlite::Result<FamilyChild> {
    let rel_str: String = row.get(2)?;
    Ok(FamilyChild {
        family_id: row.get(0)?,
        child_id: row.get(1)?,
        relation_type: ChildRelationType::from_db(&rel_str),
        birth_order: row.get(3)?,
        updated_at: row.get(4)?,
        deleted_at: row.get(5)?,
        device_id: row.get(6)?,
    })
}

fn row_to_event(row: &Row<'_>) -> rusqlite::Result<LifeEvent> {
    let date_raw: Option<String> = row.get(5)?;
    Ok(LifeEvent {
        id: row.get(0)?,
        person_id: row.get(1)?,
        family_id: row.get(2)?,
        event_type: row.get(3)?,
        title: row.get(4)?,
        event_date: date_raw
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok()),
        place: row.get(6)?,
        description: row.get(7)?,
        source_citation: row.get(8)?,
        updated_at: row.get(9)?,
        deleted_at: row.get(10)?,
        device_id: row.get(11)?,
    })
}

fn row_to_media(row: &Row<'_>) -> rusqlite::Result<MediaAsset> {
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
}

const PERSON_SELECT_COLS: &str = "id, surname, middle_name, given_name, courtesy_name, art_name, gender, generation_num, generation_char, branch_name, birth_date, death_date, is_living, birth_place, burial_place, avatar_asset_hash, life_photo_hashes, foreign_name1, foreign_name2, alias, current_residence, occupation, organization, job_title, highest_education, alma_mater, phone1, phone2, email1, email2, im_account1, im_account2, im_account3, social_url1, social_url2, blood_type, religion, notes, bio_markdown, custom_fields, updated_at, deleted_at, device_id";

fn normalize_life_photo_hashes(hashes: Vec<String>) -> AppResult<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for hash in hashes {
        if hash.len() != 64 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(AppError::Validation("无效的 SHA-256 哈希".to_string()));
        }
        if !out.contains(&hash) {
            out.push(hash);
        }
    }
    Ok(out)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

const FAMILY_SELECT_COLS: &str = "id, partner1_id, partner2_id, union_type, start_date, end_date,
    notes, updated_at, deleted_at, device_id";

pub(crate) fn insert_person_tx(
    conn: &Connection,
    person: &Person,
    record_log: bool,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO persons (
            id, surname, middle_name, given_name, courtesy_name, art_name, gender, generation_num, generation_char, branch_name, birth_date, death_date, is_living, birth_place, burial_place, avatar_asset_hash, life_photo_hashes, foreign_name1, foreign_name2, alias, current_residence, occupation, organization, job_title, highest_education, alma_mater, phone1, phone2, email1, email2, im_account1, im_account2, im_account3, social_url1, social_url2, blood_type, religion, notes, bio_markdown, custom_fields, updated_at, deleted_at, device_id
         ) VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         )",
        params![
            person.id,
            person.surname,
            person.middle_name,
            person.given_name,
            person.courtesy_name,
            person.art_name,
            person.gender.as_str(),
            person.generation_num,
            person.generation_char,
            person.branch_name,
            serialize_opt_date(&person.birth_date)?,
            serialize_opt_date(&person.death_date)?,
            if person.is_living { 1 } else { 0 },
            person.birth_place,
            person.burial_place,
            person.avatar_asset_hash,
            serde_json::to_string(&person.life_photo_hashes)?,
            person.foreign_name1,
            person.foreign_name2,
            person.alias,
            person.current_residence,
            person.occupation,
            person.organization,
            person.job_title,
            person.highest_education,
            person.alma_mater,
            person.phone1,
            person.phone2,
            person.email1,
            person.email2,
            person.im_account1,
            person.im_account2,
            person.im_account3,
            person.social_url1,
            person.social_url2,
            person.blood_type,
            person.religion,
            person.notes,
            person.bio_markdown,
            serde_json::to_string(&person.custom_fields)?,
            person.updated_at,
            person.deleted_at,
            person.device_id,
        ],
    )?;
    sync_person_fts(conn, person)?;
    if record_log {
        record_oplog(
            conn,
            "person",
            &person.id,
            "create",
            &["*"],
            person.updated_at,
            &person.device_id,
        )?;
    }
    Ok(())
}

pub(crate) fn insert_family_tx(
    conn: &Connection,
    family: &Family,
    record_log: bool,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO families (
            id, partner1_id, partner2_id, union_type, start_date, end_date,
            notes, updated_at, deleted_at, device_id
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            family.id,
            family.partner1_id,
            family.partner2_id,
            family.union_type.as_str(),
            serialize_opt_date(&family.start_date)?,
            serialize_opt_date(&family.end_date)?,
            family.notes,
            family.updated_at,
            family.deleted_at,
            family.device_id,
        ],
    )?;
    if record_log {
        record_oplog(
            conn,
            "family",
            &family.id,
            "create",
            &["*"],
            family.updated_at,
            &family.device_id,
        )?;
    }
    Ok(())
}

pub(crate) fn upsert_family_child_tx(
    conn: &Connection,
    fc: &FamilyChild,
    record_log: bool,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO family_children (
            family_id, child_id, relation_type, birth_order, updated_at, deleted_at, device_id
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(family_id, child_id) DO UPDATE SET
            relation_type = excluded.relation_type,
            birth_order = excluded.birth_order,
            updated_at = excluded.updated_at,
            deleted_at = excluded.deleted_at,
            device_id = excluded.device_id",
        params![
            fc.family_id,
            fc.child_id,
            fc.relation_type.as_str(),
            fc.birth_order,
            fc.updated_at,
            fc.deleted_at,
            fc.device_id,
        ],
    )?;
    if record_log {
        let eid = format!("{}:{}", fc.family_id, fc.child_id);
        record_oplog(
            conn,
            "family_child",
            &eid,
            "create",
            &["relationType", "birthOrder"],
            fc.updated_at,
            &fc.device_id,
        )?;
    }
    Ok(())
}

pub(crate) fn insert_event_tx(
    conn: &Connection,
    event: &LifeEvent,
    record_log: bool,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO events (
            id, person_id, family_id, event_type, title, event_date, place,
            description, source_citation, updated_at, deleted_at, device_id
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            event.id,
            event.person_id,
            event.family_id,
            event.event_type,
            event.title,
            serialize_opt_date(&event.event_date)?,
            event.place,
            event.description,
            event.source_citation,
            event.updated_at,
            event.deleted_at,
            event.device_id,
        ],
    )?;
    if record_log {
        record_oplog(
            conn,
            "event",
            &event.id,
            "create",
            &["*"],
            event.updated_at,
            &event.device_id,
        )?;
    }
    Ok(())
}

fn load_meta_conn(conn: &Connection, device_id: &str) -> AppResult<GenealogyMeta> {
    let meta = conn
        .query_row(
            "SELECT family_name, hall_name, ancestral_home, generation_poem,
                    generation_offset, notes, updated_at, device_id
             FROM genealogy_meta WHERE id = 1",
            [],
            |row| {
                Ok(GenealogyMeta {
                    family_name: row.get(0)?,
                    hall_name: row.get(1)?,
                    ancestral_home: row.get(2)?,
                    generation_poem: row.get(3)?,
                    generation_offset: row.get(4)?,
                    notes: row.get(5)?,
                    updated_at: row.get(6)?,
                    device_id: row.get(7)?,
                })
            },
        )
        .optional()?;

    Ok(meta.unwrap_or_else(|| GenealogyMeta {
        family_name: "未命名族谱".to_string(),
        hall_name: String::new(),
        ancestral_home: String::new(),
        generation_poem: String::new(),
        generation_offset: 1,
        notes: String::new(),
        updated_at: 0,
        device_id: device_id.to_string(),
    }))
}

fn load_person_conn(conn: &Connection, id: &str) -> AppResult<Person> {
    let sql = format!(
        "SELECT {} FROM persons WHERE id = ?1 AND deleted_at IS NULL",
        PERSON_SELECT_COLS
    );
    conn.query_row(&sql, [id], row_to_person)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("人物不存在: {}", id)))
}

fn load_family_conn(conn: &Connection, id: &str) -> AppResult<Family> {
    let sql = format!(
        "SELECT {} FROM families WHERE id = ?1 AND deleted_at IS NULL",
        FAMILY_SELECT_COLS
    );
    conn.query_row(&sql, [id], row_to_family)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("家庭不存在: {}", id)))
}

fn next_birth_order(conn: &Connection, family_id: &str) -> AppResult<i32> {
    let max_order: i32 = conn.query_row(
        "SELECT COALESCE(MAX(birth_order), 0) FROM family_children
         WHERE family_id = ?1 AND deleted_at IS NULL",
        [family_id],
        |row| row.get(0),
    )?;
    Ok(max_order + 1)
}

impl Database {
    fn lock_conn(&self) -> AppResult<std::sync::MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| AppError::Internal("数据库锁已损坏".to_string()))
    }

    pub fn load_graph(&self) -> AppResult<GenealogyGraph> {
        let conn = self.lock_conn()?;
        let meta = load_meta_conn(&conn, &self.device_id)?;

        let p_sql = format!(
            "SELECT {} FROM persons WHERE deleted_at IS NULL
             ORDER BY COALESCE(generation_num, 9999), id",
            PERSON_SELECT_COLS
        );
        let mut p_stmt = conn.prepare(&p_sql)?;
        let persons: Vec<Person> = p_stmt
            .query_map([], row_to_person)?
            .collect::<Result<Vec<_>, _>>()?;

        let f_sql = format!(
            "SELECT {} FROM families WHERE deleted_at IS NULL ORDER BY id",
            FAMILY_SELECT_COLS
        );
        let mut f_stmt = conn.prepare(&f_sql)?;
        let families: Vec<Family> = f_stmt
            .query_map([], row_to_family)?
            .collect::<Result<Vec<_>, _>>()?;

        let mut fc_stmt = conn.prepare(
            "SELECT family_id, child_id, relation_type, birth_order, updated_at, deleted_at, device_id
             FROM family_children WHERE deleted_at IS NULL
             ORDER BY family_id, birth_order, child_id",
        )?;
        let family_children: Vec<FamilyChild> = fc_stmt
            .query_map([], row_to_family_child)?
            .collect::<Result<Vec<_>, _>>()?;

        let mut e_stmt = conn.prepare(
            "SELECT id, person_id, family_id, event_type, title, event_date, place,
                    description, source_citation, updated_at, deleted_at, device_id
             FROM events WHERE deleted_at IS NULL
             ORDER BY updated_at ASC",
        )?;
        let events: Vec<LifeEvent> = e_stmt
            .query_map([], row_to_event)?
            .collect::<Result<Vec<_>, _>>()?;

        let mut m_stmt = conn.prepare(
            "SELECT sha256, filename, mime_type, size_bytes, caption,
                    linked_person_ids, linked_event_ids, updated_at, device_id
             FROM media_assets ORDER BY updated_at DESC",
        )?;
        let media_assets: Vec<MediaAsset> = m_stmt
            .query_map([], row_to_media)?
            .collect::<Result<Vec<_>, _>>()?;

        let stored_focal: Option<String> = conn
            .query_row(
                "SELECT value FROM vault_state WHERE key = 'suggested_focal_id'",
                [],
                |row| row.get(0),
            )
            .optional()?;

        let suggested_focal_id = stored_focal
            .filter(|id| persons.iter().any(|p| &p.id == id))
            .or_else(|| persons.first().map(|p| p.id.clone()));

        Ok(GenealogyGraph {
            meta,
            persons,
            families,
            family_children,
            events,
            media_assets,
            suggested_focal_id,
        })
    }

    pub fn get_meta(&self) -> AppResult<GenealogyMeta> {
        let conn = self.lock_conn()?;
        load_meta_conn(&conn, &self.device_id)
    }

    pub fn update_meta(&self, input: UpdateMetaInput) -> AppResult<GenealogyMeta> {
        let ts = self.next_timestamp_us();
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;
        let mut meta = load_meta_conn(&tx, &self.device_id)?;
        let mut changed: Vec<&str> = Vec::new();

        if let Some(v) = input.family_name {
            meta.family_name = v;
            changed.push("familyName");
        }
        if let Some(v) = input.hall_name {
            meta.hall_name = v;
            changed.push("hallName");
        }
        if let Some(v) = input.ancestral_home {
            meta.ancestral_home = v;
            changed.push("ancestralHome");
        }
        if let Some(v) = input.generation_poem {
            meta.generation_poem = v;
            changed.push("generationPoem");
        }
        if let Some(v) = input.generation_offset {
            meta.generation_offset = v;
            changed.push("generationOffset");
        }
        if let Some(v) = input.notes {
            meta.notes = v;
            changed.push("notes");
        }
        meta.updated_at = ts;
        meta.device_id = self.device_id.clone();

        tx.execute(
            "INSERT INTO genealogy_meta (
                id, family_name, hall_name, ancestral_home, generation_poem,
                generation_offset, notes, updated_at, device_id
             ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET
                family_name = excluded.family_name,
                hall_name = excluded.hall_name,
                ancestral_home = excluded.ancestral_home,
                generation_poem = excluded.generation_poem,
                generation_offset = excluded.generation_offset,
                notes = excluded.notes,
                updated_at = excluded.updated_at,
                device_id = excluded.device_id",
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
        record_oplog(&tx, "meta", "1", "update", &changed, ts, &self.device_id)?;
        tx.commit()?;
        Ok(meta)
    }

    pub fn create_person(&self, input: CreatePersonInput) -> AppResult<Person> {
        let life_photo_hashes = normalize_life_photo_hashes(input.life_photo_hashes)?;
        if life_photo_hashes.len() > MAX_LIFE_PHOTOS {
            return Err(AppError::Validation(
                "每位人物最多可保存 5 张生活照".to_string(),
            ));
        }
        let ts = self.next_timestamp_us();
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;
        let meta = load_meta_conn(&tx, &self.device_id)?;

        let generation_char = input.generation_char.or_else(|| {
            input
                .generation_num
                .and_then(|g| generation_char_for(&meta.generation_poem, meta.generation_offset, g))
        });

        let person = Person {
            id: Uuid::now_v7().to_string(),
            surname: input.surname.trim().to_string(),
            middle_name: input.middle_name,
            given_name: input.given_name.trim().to_string(),
            courtesy_name: input.courtesy_name,
            art_name: input.art_name,
            gender: input.gender,
            generation_num: input.generation_num,
            generation_char,
            branch_name: input.branch_name,
            birth_date: input.birth_date,
            death_date: input.death_date,
            is_living: input.is_living,
            birth_place: input.birth_place,
            burial_place: input.burial_place,
            avatar_asset_hash: input.avatar_asset_hash,
            life_photo_hashes,
            foreign_name1: input.foreign_name1,
            foreign_name2: input.foreign_name2,
            alias: input.alias,
            current_residence: input.current_residence,
            occupation: input.occupation,
            organization: input.organization,
            job_title: input.job_title,
            highest_education: input.highest_education,
            alma_mater: input.alma_mater,
            phone1: input.phone1,
            phone2: input.phone2,
            email1: input.email1,
            email2: input.email2,
            im_account1: input.im_account1,
            im_account2: input.im_account2,
            im_account3: input.im_account3,
            social_url1: input.social_url1,
            social_url2: input.social_url2,
            blood_type: input.blood_type,
            religion: input.religion,
            notes: input.notes,
            bio_markdown: input.bio_markdown,
            custom_fields: input.custom_fields.unwrap_or_else(|| json!({})),
            updated_at: ts,
            deleted_at: None,
            device_id: self.device_id.clone(),
        };

        insert_person_tx(&tx, &person, true)?;
        tx.commit()?;
        Ok(person)
    }

    pub fn update_person(&self, input: UpdatePersonInput) -> AppResult<Person> {
        let pending_avatar = match input.avatar_file_path.as_deref() {
            Some(path_str) => Some(read_avatar_file(Path::new(path_str))?),
            None => None,
        };
        let mut pending_photos: Vec<(Vec<u8>, String, String)> = Vec::new();
        if let Some(paths) = input.added_life_photo_paths.as_deref() {
            for path_str in paths {
                pending_photos.push(read_life_photo_file(Path::new(path_str))?);
            }
        }
        let pending_photo_hashes: Vec<String> = pending_photos
            .iter()
            .map(|(bytes, _, _)| sha256_hex(bytes))
            .collect();
        let has_pending_photos = !pending_photos.is_empty();
        let life_hashes_provided = input.life_photo_hashes.is_some();
        let ts = self.next_timestamp_us();
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;
        let mut person = load_person_conn(&tx, &input.id)?;
        let mut changed: Vec<&str> = Vec::new();

        let mut final_life_hashes = match input.life_photo_hashes {
            Some(hashes) => normalize_life_photo_hashes(hashes)?,
            None => person.life_photo_hashes.clone(),
        };
        for hash in &pending_photo_hashes {
            if !final_life_hashes.contains(hash) {
                final_life_hashes.push(hash.clone());
            }
        }
        if final_life_hashes.len() > MAX_LIFE_PHOTOS {
            return Err(AppError::Validation(
                "每位人物最多可保存 5 张生活照".to_string(),
            ));
        }

        if let Some(v) = input.surname {
            person.surname = v.trim().to_string();
            changed.push("surname");
        }
        if let Some(v) = input.middle_name {
            person.middle_name = v;
            changed.push("middleName");
        }
        if let Some(v) = input.given_name {
            person.given_name = v.trim().to_string();
            changed.push("givenName");
        }
        if let Some(v) = input.courtesy_name {
            person.courtesy_name = v;
            changed.push("courtesyName");
        }
        if let Some(v) = input.art_name {
            person.art_name = v;
            changed.push("artName");
        }
        if let Some(v) = input.gender {
            person.gender = v;
            changed.push("gender");
        }
        if let Some(v) = input.generation_num {
            person.generation_num = v;
            changed.push("generationNum");
        }
        if let Some(v) = input.generation_char {
            person.generation_char = v;
            changed.push("generationChar");
        }
        if let Some(v) = input.branch_name {
            person.branch_name = v;
            changed.push("branchName");
        }
        if let Some(v) = input.birth_date {
            person.birth_date = v;
            changed.push("birthDate");
        }
        if let Some(v) = input.death_date {
            person.death_date = v;
            changed.push("deathDate");
        }
        if let Some(v) = input.is_living {
            person.is_living = v;
            changed.push("isLiving");
        }
        if let Some(v) = input.birth_place {
            person.birth_place = v;
            changed.push("birthPlace");
        }
        if let Some(v) = input.burial_place {
            person.burial_place = v;
            changed.push("burialPlace");
        }
        if let Some(v) = input.avatar_asset_hash {
            person.avatar_asset_hash = v;
            changed.push("avatarAssetHash");
        }
        if let Some((bytes, filename, mime_type)) = pending_avatar {
            let asset = store_media_bytes_tx(
                &tx,
                &self.assets_dir(),
                &self.device_id,
                ts,
                &filename,
                &mime_type,
                &bytes,
                None,
                vec![person.id.clone()],
                vec![],
            )?;
            person.avatar_asset_hash = Some(asset.sha256);
            changed.push("avatarAssetHash");
        }
        if let Some(v) = input.foreign_name1 {
            person.foreign_name1 = v;
            changed.push("foreignName1");
        }
        if let Some(v) = input.foreign_name2 {
            person.foreign_name2 = v;
            changed.push("foreignName2");
        }
        if let Some(v) = input.alias {
            person.alias = v;
            changed.push("alias");
        }
        if let Some(v) = input.current_residence {
            person.current_residence = v;
            changed.push("currentResidence");
        }
        if let Some(v) = input.occupation {
            person.occupation = v;
            changed.push("occupation");
        }
        if let Some(v) = input.organization {
            person.organization = v;
            changed.push("organization");
        }
        if let Some(v) = input.job_title {
            person.job_title = v;
            changed.push("jobTitle");
        }
        if let Some(v) = input.highest_education {
            person.highest_education = v;
            changed.push("highestEducation");
        }
        if let Some(v) = input.alma_mater {
            person.alma_mater = v;
            changed.push("almaMater");
        }
        if let Some(v) = input.phone1 {
            person.phone1 = v;
            changed.push("phone1");
        }
        if let Some(v) = input.phone2 {
            person.phone2 = v;
            changed.push("phone2");
        }
        if let Some(v) = input.email1 {
            person.email1 = v;
            changed.push("email1");
        }
        if let Some(v) = input.email2 {
            person.email2 = v;
            changed.push("email2");
        }
        if let Some(v) = input.im_account1 {
            person.im_account1 = v;
            changed.push("imAccount1");
        }
        if let Some(v) = input.im_account2 {
            person.im_account2 = v;
            changed.push("imAccount2");
        }
        if let Some(v) = input.im_account3 {
            person.im_account3 = v;
            changed.push("imAccount3");
        }
        if let Some(v) = input.social_url1 {
            person.social_url1 = v;
            changed.push("socialUrl1");
        }
        if let Some(v) = input.social_url2 {
            person.social_url2 = v;
            changed.push("socialUrl2");
        }
        if let Some(v) = input.blood_type {
            person.blood_type = v;
            changed.push("bloodType");
        }
        if let Some(v) = input.religion {
            person.religion = v;
            changed.push("religion");
        }
        if let Some(v) = input.notes {
            person.notes = v;
            changed.push("notes");
        }
        if has_pending_photos {
            for (bytes, filename, mime_type) in pending_photos {
                store_media_bytes_tx(
                    &tx,
                    &self.assets_dir(),
                    &self.device_id,
                    ts,
                    &filename,
                    &mime_type,
                    &bytes,
                    None,
                    vec![person.id.clone()],
                    vec![],
                )?;
            }
        }
        if life_hashes_provided || has_pending_photos {
            person.life_photo_hashes = final_life_hashes;
            changed.push("lifePhotoHashes");
        }
        if let Some(v) = input.bio_markdown {
            person.bio_markdown = v;
            changed.push("bioMarkdown");
        }
        if let Some(v) = input.custom_fields {
            person.custom_fields = v;
            changed.push("customFields");
        }

        person.updated_at = ts;
        person.device_id = self.device_id.clone();

        tx.execute(
            "UPDATE persons SET
                surname = ?, middle_name = ?, given_name = ?, courtesy_name = ?, art_name = ?, gender = ?, generation_num = ?, generation_char = ?, branch_name = ?, birth_date = ?, death_date = ?, is_living = ?, birth_place = ?, burial_place = ?, avatar_asset_hash = ?, life_photo_hashes = ?, foreign_name1 = ?, foreign_name2 = ?, alias = ?, current_residence = ?, occupation = ?, organization = ?, job_title = ?, highest_education = ?, alma_mater = ?, phone1 = ?, phone2 = ?, email1 = ?, email2 = ?, im_account1 = ?, im_account2 = ?, im_account3 = ?, social_url1 = ?, social_url2 = ?, blood_type = ?, religion = ?, notes = ?, bio_markdown = ?, custom_fields = ?, updated_at = ?, deleted_at = ?, device_id = ?
             WHERE id = ?",
            params![
                person.surname,
                person.middle_name,
                person.given_name,
                person.courtesy_name,
                person.art_name,
                person.gender.as_str(),
                person.generation_num,
                person.generation_char,
                person.branch_name,
                serialize_opt_date(&person.birth_date)?,
                serialize_opt_date(&person.death_date)?,
                if person.is_living { 1 } else { 0 },
                person.birth_place,
                person.burial_place,
                person.avatar_asset_hash,
                serde_json::to_string(&person.life_photo_hashes)?,
                person.foreign_name1,
                person.foreign_name2,
                person.alias,
                person.current_residence,
                person.occupation,
                person.organization,
                person.job_title,
                person.highest_education,
                person.alma_mater,
                person.phone1,
                person.phone2,
                person.email1,
                person.email2,
                person.im_account1,
                person.im_account2,
                person.im_account3,
                person.social_url1,
                person.social_url2,
                person.blood_type,
                person.religion,
                person.notes,
                person.bio_markdown,
                serde_json::to_string(&person.custom_fields)?,
                person.updated_at,
                person.deleted_at,
                person.device_id,
                person.id,
            ],
        )?;
        sync_person_fts(&tx, &person)?;
        record_oplog(
            &tx,
            "person",
            &person.id,
            "update",
            &changed,
            ts,
            &self.device_id,
        )?;
        tx.commit()?;
        Ok(person)
    }

    pub fn soft_delete_person(&self, id: &str) -> AppResult<()> {
        let ts = self.next_timestamp_us();
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;
        let _existing = load_person_conn(&tx, id)?;

        tx.execute(
            "UPDATE persons SET deleted_at = ?1, updated_at = ?1, device_id = ?2 WHERE id = ?3",
            params![ts, self.device_id, id],
        )?;
        tx.execute(
            "UPDATE family_children SET deleted_at = ?1, updated_at = ?1, device_id = ?2
             WHERE child_id = ?3 AND deleted_at IS NULL",
            params![ts, self.device_id, id],
        )?;
        tx.execute(
            "UPDATE families SET partner1_id = NULL, updated_at = ?1, device_id = ?2
             WHERE partner1_id = ?3 AND deleted_at IS NULL",
            params![ts, self.device_id, id],
        )?;
        tx.execute(
            "UPDATE families SET partner2_id = NULL, updated_at = ?1, device_id = ?2
             WHERE partner2_id = ?3 AND deleted_at IS NULL",
            params![ts, self.device_id, id],
        )?;
        tx.execute("DELETE FROM persons_fts WHERE person_id = ?1", [id])?;
        record_oplog(
            &tx,
            "person",
            id,
            "delete",
            &["deletedAt"],
            ts,
            &self.device_id,
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn create_family(&self, input: CreateFamilyInput) -> AppResult<Family> {
        let ts = self.next_timestamp_us();
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;

        if let Some(ref p1) = input.partner1_id {
            load_person_conn(&tx, p1)?;
        }
        if let Some(ref p2) = input.partner2_id {
            load_person_conn(&tx, p2)?;
        }

        let family = Family {
            id: Uuid::now_v7().to_string(),
            partner1_id: input.partner1_id,
            partner2_id: input.partner2_id,
            union_type: input.union_type,
            start_date: input.start_date,
            end_date: input.end_date,
            notes: input.notes,
            updated_at: ts,
            deleted_at: None,
            device_id: self.device_id.clone(),
        };

        insert_family_tx(&tx, &family, true)?;
        tx.commit()?;
        Ok(family)
    }

    pub fn update_family(&self, input: UpdateFamilyInput) -> AppResult<Family> {
        let ts = self.next_timestamp_us();
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;
        let mut family = load_family_conn(&tx, &input.id)?;
        let mut changed: Vec<&str> = Vec::new();

        if let Some(v) = input.partner1_id {
            if let Some(ref pid) = v {
                load_person_conn(&tx, pid)?;
            }
            family.partner1_id = v;
            changed.push("partner1Id");
        }
        if let Some(v) = input.partner2_id {
            if let Some(ref pid) = v {
                load_person_conn(&tx, pid)?;
            }
            family.partner2_id = v;
            changed.push("partner2Id");
        }
        if let Some(v) = input.union_type {
            family.union_type = v;
            changed.push("unionType");
        }
        if let Some(v) = input.start_date {
            family.start_date = v;
            changed.push("startDate");
        }
        if let Some(v) = input.end_date {
            family.end_date = v;
            changed.push("endDate");
        }
        if let Some(v) = input.notes {
            family.notes = v;
            changed.push("notes");
        }
        family.updated_at = ts;
        family.device_id = self.device_id.clone();

        tx.execute(
            "UPDATE families SET
                partner1_id = ?1, partner2_id = ?2, union_type = ?3,
                start_date = ?4, end_date = ?5, notes = ?6,
                updated_at = ?7, device_id = ?8
             WHERE id = ?9",
            params![
                family.partner1_id,
                family.partner2_id,
                family.union_type.as_str(),
                serialize_opt_date(&family.start_date)?,
                serialize_opt_date(&family.end_date)?,
                family.notes,
                family.updated_at,
                family.device_id,
                family.id,
            ],
        )?;
        record_oplog(
            &tx,
            "family",
            &family.id,
            "update",
            &changed,
            ts,
            &self.device_id,
        )?;
        tx.commit()?;
        Ok(family)
    }

    pub fn link_child(&self, input: LinkChildInput) -> AppResult<FamilyChild> {
        let ts = self.next_timestamp_us();
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;
        load_family_conn(&tx, &input.family_id)?;
        load_person_conn(&tx, &input.child_id)?;

        let birth_order = match input.birth_order {
            Some(v) => v,
            None => next_birth_order(&tx, &input.family_id)?,
        };
        let fc = FamilyChild {
            family_id: input.family_id,
            child_id: input.child_id,
            relation_type: input.relation_type,
            birth_order,
            updated_at: ts,
            deleted_at: None,
            device_id: self.device_id.clone(),
        };
        upsert_family_child_tx(&tx, &fc, true)?;
        tx.commit()?;
        Ok(fc)
    }

    pub fn unlink_child(&self, family_id: &str, child_id: &str) -> AppResult<()> {
        let ts = self.next_timestamp_us();
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "UPDATE family_children SET deleted_at = ?1, updated_at = ?1, device_id = ?2
             WHERE family_id = ?3 AND child_id = ?4",
            params![ts, self.device_id, family_id, child_id],
        )?;
        let eid = format!("{}:{}", family_id, child_id);
        record_oplog(
            &tx,
            "family_child",
            &eid,
            "delete",
            &["deletedAt"],
            ts,
            &self.device_id,
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn add_quick_relation(&self, input: QuickRelationInput) -> AppResult<QuickRelationResult> {
        let ts = self.next_timestamp_us();
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;
        let meta = load_meta_conn(&tx, &self.device_id)?;
        let anchor = load_person_conn(&tx, &input.anchor_person_id)?;

        let build_person = |default_surname: String,
                            default_given: String,
                            default_gender: Gender,
                            default_gen: Option<i32>,
                            default_branch: Option<String>,
                            default_living: bool|
         -> Person {
            let override_in = input.person.clone();
            let gen_num = override_in
                .as_ref()
                .and_then(|p| p.generation_num)
                .or(default_gen);
            let gen_char = override_in
                .as_ref()
                .and_then(|p| p.generation_char.clone())
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    gen_num.and_then(|g| {
                        generation_char_for(&meta.generation_poem, meta.generation_offset, g)
                    })
                });
            match override_in {
                Some(p) => Person {
                    id: Uuid::now_v7().to_string(),
                    surname: if p.surname.trim().is_empty() {
                        default_surname
                    } else {
                        p.surname.trim().to_string()
                    },
                    middle_name: p.middle_name,
                    given_name: if p.given_name.trim().is_empty() {
                        default_given
                    } else {
                        p.given_name.trim().to_string()
                    },
                    courtesy_name: p.courtesy_name,
                    art_name: p.art_name,
                    gender: if p.gender == Gender::U {
                        default_gender
                    } else {
                        p.gender
                    },
                    generation_num: gen_num,
                    generation_char: gen_char,
                    branch_name: p.branch_name.or(default_branch),
                    birth_date: p.birth_date,
                    death_date: p.death_date,
                    is_living: p.is_living,
                    birth_place: p.birth_place,
                    burial_place: p.burial_place,
                    avatar_asset_hash: p.avatar_asset_hash,
                    life_photo_hashes: p.life_photo_hashes,
                    foreign_name1: p.foreign_name1,
                    foreign_name2: p.foreign_name2,
                    alias: p.alias,
                    current_residence: p.current_residence,
                    occupation: p.occupation,
                    organization: p.organization,
                    job_title: p.job_title,
                    highest_education: p.highest_education,
                    alma_mater: p.alma_mater,
                    phone1: p.phone1,
                    phone2: p.phone2,
                    email1: p.email1,
                    email2: p.email2,
                    im_account1: p.im_account1,
                    im_account2: p.im_account2,
                    im_account3: p.im_account3,
                    social_url1: p.social_url1,
                    social_url2: p.social_url2,
                    blood_type: p.blood_type,
                    religion: p.religion,
                    notes: p.notes,
                    bio_markdown: p.bio_markdown,
                    custom_fields: p.custom_fields.unwrap_or_else(|| json!({})),
                    updated_at: ts,
                    deleted_at: None,
                    device_id: self.device_id.clone(),
                },
                None => Person {
                    id: Uuid::now_v7().to_string(),
                    surname: default_surname,
                    middle_name: None,
                    given_name: default_given,
                    courtesy_name: None,
                    art_name: None,
                    gender: default_gender,
                    generation_num: gen_num,
                    generation_char: gen_char,
                    branch_name: default_branch,
                    birth_date: None,
                    death_date: None,
                    is_living: default_living,
                    birth_place: None,
                    burial_place: None,
                    avatar_asset_hash: None,
                    life_photo_hashes: Vec::new(),
                    foreign_name1: None,
                    foreign_name2: None,
                    alias: None,
                    current_residence: None,
                    occupation: None,
                    organization: None,
                    job_title: None,
                    highest_education: None,
                    alma_mater: None,
                    phone1: None,
                    phone2: None,
                    email1: None,
                    email2: None,
                    im_account1: None,
                    im_account2: None,
                    im_account3: None,
                    social_url1: None,
                    social_url2: None,
                    blood_type: None,
                    religion: None,
                    notes: None,
                    bio_markdown: String::new(),
                    custom_fields: json!({}),
                    updated_at: ts,
                    deleted_at: None,
                    device_id: self.device_id.clone(),
                },
            }
        };

        let result = match input.kind {
            QuickRelationKind::Parents => {
                let parent_fam_sql = format!(
                    "SELECT {} FROM families f
                     JOIN family_children fc ON fc.family_id = f.id
                     WHERE fc.child_id = ?1 AND fc.deleted_at IS NULL AND f.deleted_at IS NULL
                     ORDER BY CASE fc.relation_type WHEN 'biological' THEN 0 ELSE 1 END, f.updated_at ASC
                     LIMIT 1",
                    FAMILY_SELECT_COLS
                        .split(',')
                        .map(|c| format!("f.{}", c.trim()))
                        .collect::<Vec<_>>()
                        .join(", ")
                );
                let existing_fam: Option<Family> = tx
                    .query_row(&parent_fam_sql, [&anchor.id], row_to_family)
                    .optional()?;

                let parent_gen = anchor.generation_num.map(|g| g - 1);
                if let Some(mut fam) = existing_fam {
                    if fam.partner1_id.is_none() || fam.partner2_id.is_none() {
                        let existing_partner_gender = fam
                            .partner1_id
                            .as_deref()
                            .or(fam.partner2_id.as_deref())
                            .and_then(|pid| load_person_conn(&tx, pid).ok())
                            .map(|p| p.gender);
                        let (default_gender, default_surname, default_given) =
                            if existing_partner_gender == Some(Gender::M) {
                                (Gender::F, String::new(), "氏".to_string())
                            } else {
                                (Gender::M, anchor.surname.clone(), "父".to_string())
                            };
                        let parent = build_person(
                            default_surname,
                            default_given,
                            default_gender,
                            parent_gen,
                            anchor.branch_name.clone(),
                            true,
                        );
                        insert_person_tx(&tx, &parent, true)?;

                        if fam.partner1_id.is_none() {
                            fam.partner1_id = Some(parent.id.clone());
                            tx.execute(
                                "UPDATE families SET partner1_id = ?1, updated_at = ?2, device_id = ?3 WHERE id = ?4",
                                params![parent.id, ts, self.device_id, fam.id],
                            )?;
                            record_oplog(&tx, "family", &fam.id, "update", &["partner1Id"], ts, &self.device_id)?;
                        } else {
                            fam.partner2_id = Some(parent.id.clone());
                            tx.execute(
                                "UPDATE families SET partner2_id = ?1, updated_at = ?2, device_id = ?3 WHERE id = ?4",
                                params![parent.id, ts, self.device_id, fam.id],
                            )?;
                            record_oplog(&tx, "family", &fam.id, "update", &["partner2Id"], ts, &self.device_id)?;
                        }
                        fam.updated_at = ts;
                        QuickRelationResult {
                            created_person: parent,
                            family: fam,
                            family_child: None,
                        }
                    } else {
                        let parent = build_person(
                            anchor.surname.clone(),
                            "新亲".to_string(),
                            Gender::U,
                            parent_gen,
                            anchor.branch_name.clone(),
                            true,
                        );
                        insert_person_tx(&tx, &parent, true)?;
                        let new_fam = Family {
                            id: Uuid::now_v7().to_string(),
                            partner1_id: Some(parent.id.clone()),
                            partner2_id: None,
                            union_type: input.union_type.unwrap_or(UnionType::Marriage),
                            start_date: None,
                            end_date: None,
                            notes: String::new(),
                            updated_at: ts,
                            deleted_at: None,
                            device_id: self.device_id.clone(),
                        };
                        insert_family_tx(&tx, &new_fam, true)?;
                        let fc = FamilyChild {
                            family_id: new_fam.id.clone(),
                            child_id: anchor.id.clone(),
                            relation_type: input
                                .child_relation_type
                                .unwrap_or(ChildRelationType::Adopted),
                            birth_order: 1,
                            updated_at: ts,
                            deleted_at: None,
                            device_id: self.device_id.clone(),
                        };
                        upsert_family_child_tx(&tx, &fc, true)?;
                        QuickRelationResult {
                            created_person: parent,
                            family: new_fam,
                            family_child: Some(fc),
                        }
                    }
                } else {
                    let parent = build_person(
                        anchor.surname.clone(),
                        "父".to_string(),
                        Gender::M,
                        parent_gen,
                        anchor.branch_name.clone(),
                        true,
                    );
                    insert_person_tx(&tx, &parent, true)?;
                    let new_fam = Family {
                        id: Uuid::now_v7().to_string(),
                        partner1_id: Some(parent.id.clone()),
                        partner2_id: None,
                        union_type: input.union_type.unwrap_or(UnionType::Marriage),
                        start_date: None,
                        end_date: None,
                        notes: String::new(),
                        updated_at: ts,
                        deleted_at: None,
                        device_id: self.device_id.clone(),
                    };
                    insert_family_tx(&tx, &new_fam, true)?;
                    let fc = FamilyChild {
                        family_id: new_fam.id.clone(),
                        child_id: anchor.id.clone(),
                        relation_type: input
                            .child_relation_type
                            .unwrap_or(ChildRelationType::Biological),
                        birth_order: 1,
                        updated_at: ts,
                        deleted_at: None,
                        device_id: self.device_id.clone(),
                    };
                    upsert_family_child_tx(&tx, &fc, true)?;
                    QuickRelationResult {
                        created_person: parent,
                        family: new_fam,
                        family_child: Some(fc),
                    }
                }
            }
            QuickRelationKind::Spouse => {
                let default_gender = match anchor.gender {
                    Gender::M => Gender::F,
                    Gender::F => Gender::M,
                    _ => Gender::U,
                };
                let spouse = build_person(
                    String::new(),
                    "配偶".to_string(),
                    default_gender,
                    anchor.generation_num,
                    anchor.branch_name.clone(),
                    anchor.is_living,
                );
                insert_person_tx(&tx, &spouse, true)?;
                let (p1, p2) = if anchor.gender == Gender::F {
                    (Some(spouse.id.clone()), Some(anchor.id.clone()))
                } else {
                    (Some(anchor.id.clone()), Some(spouse.id.clone()))
                };
                let fam = Family {
                    id: Uuid::now_v7().to_string(),
                    partner1_id: p1,
                    partner2_id: p2,
                    union_type: input.union_type.unwrap_or(UnionType::Marriage),
                    start_date: None,
                    end_date: None,
                    notes: String::new(),
                    updated_at: ts,
                    deleted_at: None,
                    device_id: self.device_id.clone(),
                };
                insert_family_tx(&tx, &fam, true)?;
                QuickRelationResult {
                    created_person: spouse,
                    family: fam,
                    family_child: None,
                }
            }
            QuickRelationKind::Child => {
                let fam = if let Some(ref target_id) = input.target_family_id {
                    load_family_conn(&tx, target_id)?
                } else {
                    let sql = format!(
                        "SELECT {} FROM families
                         WHERE (partner1_id = ?1 OR partner2_id = ?1) AND deleted_at IS NULL
                         ORDER BY updated_at DESC LIMIT 1",
                        FAMILY_SELECT_COLS
                    );
                    match tx.query_row(&sql, [&anchor.id], row_to_family).optional()? {
                        Some(f) => f,
                        None => {
                            let new_fam = Family {
                                id: Uuid::now_v7().to_string(),
                                partner1_id: Some(anchor.id.clone()),
                                partner2_id: None,
                                union_type: UnionType::Marriage,
                                start_date: None,
                                end_date: None,
                                notes: String::new(),
                                updated_at: ts,
                                deleted_at: None,
                                device_id: self.device_id.clone(),
                            };
                            insert_family_tx(&tx, &new_fam, true)?;
                            new_fam
                        }
                    }
                };

                let child_gen = anchor.generation_num.map(|g| g + 1);
                let suggested_char = child_gen.and_then(|g| {
                    generation_char_for(&meta.generation_poem, meta.generation_offset, g)
                });
                let default_given = suggested_char
                    .as_deref()
                    .map(|c| format!("{}新", c))
                    .unwrap_or_else(|| "子".to_string());
                let child = build_person(
                    anchor.surname.clone(),
                    default_given,
                    Gender::U,
                    child_gen,
                    anchor.branch_name.clone(),
                    true,
                );
                insert_person_tx(&tx, &child, true)?;

                let order = next_birth_order(&tx, &fam.id)?;
                let fc = FamilyChild {
                    family_id: fam.id.clone(),
                    child_id: child.id.clone(),
                    relation_type: input
                        .child_relation_type
                        .unwrap_or(ChildRelationType::Biological),
                    birth_order: order,
                    updated_at: ts,
                    deleted_at: None,
                    device_id: self.device_id.clone(),
                };
                upsert_family_child_tx(&tx, &fc, true)?;
                QuickRelationResult {
                    created_person: child,
                    family: fam,
                    family_child: Some(fc),
                }
            }
            QuickRelationKind::Sibling => {
                let parent_fam_sql = format!(
                    "SELECT {} FROM families f
                     JOIN family_children fc ON fc.family_id = f.id
                     WHERE fc.child_id = ?1 AND fc.deleted_at IS NULL AND f.deleted_at IS NULL
                     ORDER BY CASE fc.relation_type WHEN 'biological' THEN 0 ELSE 1 END, f.updated_at ASC
                     LIMIT 1",
                    FAMILY_SELECT_COLS
                        .split(',')
                        .map(|c| format!("f.{}", c.trim()))
                        .collect::<Vec<_>>()
                        .join(", ")
                );
                let fam = match tx
                    .query_row(&parent_fam_sql, [&anchor.id], row_to_family)
                    .optional()?
                {
                    Some(f) => f,
                    None => {
                        let new_fam = Family {
                            id: Uuid::now_v7().to_string(),
                            partner1_id: None,
                            partner2_id: None,
                            union_type: UnionType::Marriage,
                            start_date: None,
                            end_date: None,
                            notes: "同辈占位家庭".to_string(),
                            updated_at: ts,
                            deleted_at: None,
                            device_id: self.device_id.clone(),
                        };
                        insert_family_tx(&tx, &new_fam, true)?;
                        let anchor_fc = FamilyChild {
                            family_id: new_fam.id.clone(),
                            child_id: anchor.id.clone(),
                            relation_type: ChildRelationType::Biological,
                            birth_order: 1,
                            updated_at: ts,
                            deleted_at: None,
                            device_id: self.device_id.clone(),
                        };
                        upsert_family_child_tx(&tx, &anchor_fc, true)?;
                        new_fam
                    }
                };

                let sibling = build_person(
                    anchor.surname.clone(),
                    "同辈".to_string(),
                    Gender::U,
                    anchor.generation_num,
                    anchor.branch_name.clone(),
                    anchor.is_living,
                );
                insert_person_tx(&tx, &sibling, true)?;

                let order = next_birth_order(&tx, &fam.id)?;
                let fc = FamilyChild {
                    family_id: fam.id.clone(),
                    child_id: sibling.id.clone(),
                    relation_type: input
                        .child_relation_type
                        .unwrap_or(ChildRelationType::Biological),
                    birth_order: order,
                    updated_at: ts,
                    deleted_at: None,
                    device_id: self.device_id.clone(),
                };
                upsert_family_child_tx(&tx, &fc, true)?;
                QuickRelationResult {
                    created_person: sibling,
                    family: fam,
                    family_child: Some(fc),
                }
            }
        };

        tx.commit()?;
        Ok(result)
    }

    pub fn create_event(&self, input: CreateEventInput) -> AppResult<LifeEvent> {
        let ts = self.next_timestamp_us();
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;
        if let Some(ref pid) = input.person_id {
            load_person_conn(&tx, pid)?;
        }
        if let Some(ref fid) = input.family_id {
            load_family_conn(&tx, fid)?;
        }

        let event = LifeEvent {
            id: Uuid::now_v7().to_string(),
            person_id: input.person_id,
            family_id: input.family_id,
            event_type: input.event_type,
            title: input.title,
            event_date: input.event_date,
            place: input.place,
            description: input.description,
            source_citation: input.source_citation,
            updated_at: ts,
            deleted_at: None,
            device_id: self.device_id.clone(),
        };
        insert_event_tx(&tx, &event, true)?;
        tx.commit()?;
        Ok(event)
    }

    pub fn update_event(&self, input: UpdateEventInput) -> AppResult<LifeEvent> {
        let ts = self.next_timestamp_us();
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;
        let mut event = tx
            .query_row(
                "SELECT id, person_id, family_id, event_type, title, event_date, place,
                        description, source_citation, updated_at, deleted_at, device_id
                 FROM events WHERE id = ?1 AND deleted_at IS NULL",
                [&input.id],
                row_to_event,
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("大事记不存在: {}", input.id)))?;

        let mut changed: Vec<&str> = Vec::new();
        if let Some(v) = input.event_type {
            event.event_type = v;
            changed.push("eventType");
        }
        if let Some(v) = input.title {
            event.title = v;
            changed.push("title");
        }
        if let Some(v) = input.event_date {
            event.event_date = v;
            changed.push("eventDate");
        }
        if let Some(v) = input.place {
            event.place = v;
            changed.push("place");
        }
        if let Some(v) = input.description {
            event.description = v;
            changed.push("description");
        }
        if let Some(v) = input.source_citation {
            event.source_citation = v;
            changed.push("sourceCitation");
        }
        event.updated_at = ts;
        event.device_id = self.device_id.clone();

        tx.execute(
            "UPDATE events SET
                event_type = ?1, title = ?2, event_date = ?3, place = ?4,
                description = ?5, source_citation = ?6, updated_at = ?7, device_id = ?8
             WHERE id = ?9",
            params![
                event.event_type,
                event.title,
                serialize_opt_date(&event.event_date)?,
                event.place,
                event.description,
                event.source_citation,
                event.updated_at,
                event.device_id,
                event.id,
            ],
        )?;
        record_oplog(
            &tx,
            "event",
            &event.id,
            "update",
            &changed,
            ts,
            &self.device_id,
        )?;
        tx.commit()?;
        Ok(event)
    }

    pub fn delete_event(&self, id: &str) -> AppResult<()> {
        let ts = self.next_timestamp_us();
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "UPDATE events SET deleted_at = ?1, updated_at = ?1, device_id = ?2 WHERE id = ?3",
            params![ts, self.device_id, id],
        )?;
        record_oplog(
            &tx,
            "event",
            id,
            "delete",
            &["deletedAt"],
            ts,
            &self.device_id,
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn search_persons(&self, query: &str, limit: usize) -> AppResult<Vec<SearchPersonResult>> {
        let trimmed = query.trim();
        let lim = limit.clamp(1, 100) as i64;
        let conn = self.lock_conn()?;

        if trimmed.is_empty() {
            let sql = format!(
                "SELECT {} FROM persons WHERE deleted_at IS NULL
                 ORDER BY COALESCE(generation_num, 9999), id LIMIT ?1",
                PERSON_SELECT_COLS
            );
            let mut stmt = conn.prepare(&sql)?;
            let results = stmt
                .query_map([lim], row_to_person)?
                .collect::<Result<Vec<_>, _>>()?
                .into_iter()
                .map(|person| SearchPersonResult {
                    person,
                    snippet: None,
                })
                .collect();
            return Ok(results);
        }

        let fts_query = build_fts_query(trimmed);
        let mut results: Vec<SearchPersonResult> = Vec::new();
        if !fts_query.is_empty() {
            let sql = format!(
                "SELECT {} FROM persons p
                 JOIN persons_fts f ON f.person_id = p.id
                 WHERE p.deleted_at IS NULL AND persons_fts MATCH ?1
                 ORDER BY bm25(persons_fts)
                 LIMIT ?2",
                PERSON_SELECT_COLS
                    .split(',')
                    .map(|c| format!("p.{}", c.trim()))
                    .collect::<Vec<_>>()
                    .join(", ")
            );
            let mut stmt = conn.prepare(&sql)?;
            let found = stmt
                .query_map(params![fts_query, lim], row_to_person)?
                .collect::<Result<Vec<_>, _>>()?;
            for person in found {
                let snippet = extract_snippet(&person, trimmed);
                results.push(SearchPersonResult { person, snippet });
            }
        }

        // Fallback LIKE scan for partial non-tokenized matches
        if results.is_empty() {
            let pattern = format!("%{}%", trimmed);
            let sql = format!(
                "SELECT {} FROM persons WHERE deleted_at IS NULL AND (
                    (surname || COALESCE(middle_name, '') || given_name) LIKE ?1
                    OR COALESCE(middle_name, '') LIKE ?1
                    OR COALESCE(courtesy_name, '') LIKE ?1
                    OR COALESCE(art_name, '') LIKE ?1
                    OR COALESCE(generation_char, '') LIKE ?1
                    OR COALESCE(branch_name, '') LIKE ?1
                    OR COALESCE(birth_place, '') LIKE ?1
                    OR COALESCE(burial_place, '') LIKE ?1
                    OR COALESCE(foreign_name1, '') LIKE ?1
                    OR COALESCE(foreign_name2, '') LIKE ?1
                    OR COALESCE(alias, '') LIKE ?1
                    OR COALESCE(current_residence, '') LIKE ?1
                    OR COALESCE(occupation, '') LIKE ?1
                    OR COALESCE(organization, '') LIKE ?1
                    OR COALESCE(job_title, '') LIKE ?1
                    OR COALESCE(highest_education, '') LIKE ?1
                    OR COALESCE(alma_mater, '') LIKE ?1
                    OR COALESCE(phone1, '') LIKE ?1
                    OR COALESCE(phone2, '') LIKE ?1
                    OR COALESCE(email1, '') LIKE ?1
                    OR COALESCE(email2, '') LIKE ?1
                    OR COALESCE(im_account1, '') LIKE ?1
                    OR COALESCE(im_account2, '') LIKE ?1
                    OR COALESCE(im_account3, '') LIKE ?1
                    OR COALESCE(social_url1, '') LIKE ?1
                    OR COALESCE(social_url2, '') LIKE ?1
                    OR COALESCE(blood_type, '') LIKE ?1
                    OR COALESCE(religion, '') LIKE ?1
                    OR COALESCE(notes, '') LIKE ?1
                    OR bio_markdown LIKE ?1
                 ) LIMIT ?2",
                PERSON_SELECT_COLS
            );
            let mut stmt = conn.prepare(&sql)?;
            let found = stmt
                .query_map(params![pattern, lim], row_to_person)?
                .collect::<Result<Vec<_>, _>>()?;
            for person in found {
                let snippet = extract_snippet(&person, trimmed);
                results.push(SearchPersonResult { person, snippet });
            }
        }

        Ok(results)
    }

    pub fn oplog_count(&self) -> AppResult<i64> {
        let conn = self.lock_conn()?;
        let count: i64 =
            conn.query_row("SELECT COUNT(*) FROM _sync_oplog", [], |row| row.get(0))?;
        Ok(count)
    }

    pub fn pending_oplog_count(&self) -> AppResult<usize> {
        let conn = self.lock_conn()?;
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM _sync_oplog WHERE synced = 0",
            [],
            |row| row.get(0),
        )?;
        Ok(count.max(0) as usize)
    }

    pub fn max_oplog_seq(&self) -> AppResult<i64> {
        let conn = self.lock_conn()?;
        let seq: i64 = conn.query_row(
            "SELECT COALESCE(MAX(seq), 0) FROM _sync_oplog",
            [],
            |row| row.get(0),
        )?;
        Ok(seq)
    }

    pub fn mark_oplog_synced(&self, up_to_seq: i64) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE _sync_oplog SET synced = 1 WHERE seq <= ?1 AND synced = 0",
            [up_to_seq],
        )?;
        Ok(())
    }

    pub fn get_vault_state(&self, key: &str) -> AppResult<Option<String>> {
        let conn = self.lock_conn()?;
        let val = conn
            .query_row(
                "SELECT value FROM vault_state WHERE key = ?1",
                [key],
                |row| row.get(0),
            )
            .optional()?;
        Ok(val)
    }

    pub fn set_vault_state(&self, key: &str, value: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "INSERT OR REPLACE INTO vault_state (key, value) VALUES (?1, ?2)",
            params![key, value],
        )?;
        Ok(())
    }

    /// Loads ALL domain records including soft-deleted tombstones for sync merging.
    pub fn load_all_sync_entities(&self) -> AppResult<FullSyncSnapshot> {
        let conn = self.lock_conn()?;
        let meta = load_meta_conn(&conn, &self.device_id)?;

        let p_sql = format!("SELECT {} FROM persons ORDER BY id", PERSON_SELECT_COLS);
        let mut p_stmt = conn.prepare(&p_sql)?;
        let persons: Vec<Person> = p_stmt
            .query_map([], row_to_person)?
            .collect::<Result<Vec<_>, _>>()?;

        let f_sql = format!("SELECT {} FROM families ORDER BY id", FAMILY_SELECT_COLS);
        let mut f_stmt = conn.prepare(&f_sql)?;
        let families: Vec<Family> = f_stmt
            .query_map([], row_to_family)?
            .collect::<Result<Vec<_>, _>>()?;

        let mut fc_stmt = conn.prepare(
            "SELECT family_id, child_id, relation_type, birth_order, updated_at, deleted_at, device_id
             FROM family_children ORDER BY family_id, child_id",
        )?;
        let family_children: Vec<FamilyChild> = fc_stmt
            .query_map([], row_to_family_child)?
            .collect::<Result<Vec<_>, _>>()?;

        let mut e_stmt = conn.prepare(
            "SELECT id, person_id, family_id, event_type, title, event_date, place,
                    description, source_citation, updated_at, deleted_at, device_id
             FROM events ORDER BY id",
        )?;
        let events: Vec<LifeEvent> = e_stmt
            .query_map([], row_to_event)?
            .collect::<Result<Vec<_>, _>>()?;

        let mut m_stmt = conn.prepare(
            "SELECT sha256, filename, mime_type, size_bytes, caption,
                    linked_person_ids, linked_event_ids, updated_at, device_id
             FROM media_assets ORDER BY sha256",
        )?;
        let media_assets: Vec<MediaAsset> = m_stmt
            .query_map([], row_to_media)?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(FullSyncSnapshot {
            meta,
            persons,
            families,
            family_children,
            events,
            media_assets,
        })
    }

    pub fn load_sync_base_map(&self) -> AppResult<std::collections::HashMap<String, String>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn.prepare("SELECT entity_key, payload_json FROM sync_base_state")?;
        let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
        let mut map = std::collections::HashMap::new();
        for item in rows {
            let (k, v) = item?;
            map.insert(k, v);
        }
        Ok(map)
    }

    pub fn apply_merged_sync_state(
        &self,
        snapshot: &FullSyncSnapshot,
        base_map: &std::collections::BTreeMap<String, (String, String, i64, Option<i64>)>,
    ) -> AppResult<()> {
        let conn = self.lock_conn()?;
        let tx = conn.unchecked_transaction()?;

        // Meta
        tx.execute(
            "INSERT INTO genealogy_meta (
                id, family_name, hall_name, ancestral_home, generation_poem,
                generation_offset, notes, updated_at, device_id
             ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET
                family_name = excluded.family_name,
                hall_name = excluded.hall_name,
                ancestral_home = excluded.ancestral_home,
                generation_poem = excluded.generation_poem,
                generation_offset = excluded.generation_offset,
                notes = excluded.notes,
                updated_at = excluded.updated_at,
                device_id = excluded.device_id",
            params![
                snapshot.meta.family_name,
                snapshot.meta.hall_name,
                snapshot.meta.ancestral_home,
                snapshot.meta.generation_poem,
                snapshot.meta.generation_offset,
                snapshot.meta.notes,
                snapshot.meta.updated_at,
                snapshot.meta.device_id,
            ],
        )?;

        // Disable FK checks transiently while upserting merged entities in arbitrary order
        tx.execute_batch("PRAGMA defer_foreign_keys = ON;")?;

        for p in &snapshot.persons {
            tx.execute(
                "INSERT INTO persons (
                    id, surname, middle_name, given_name, courtesy_name, art_name, gender, generation_num, generation_char, branch_name, birth_date, death_date, is_living, birth_place, burial_place, avatar_asset_hash, life_photo_hashes, foreign_name1, foreign_name2, alias, current_residence, occupation, organization, job_title, highest_education, alma_mater, phone1, phone2, email1, email2, im_account1, im_account2, im_account3, social_url1, social_url2, blood_type, religion, notes, bio_markdown, custom_fields, updated_at, deleted_at, device_id
                 ) VALUES (
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
                 )
                 ON CONFLICT(id) DO UPDATE SET
                    surname = excluded.surname, middle_name = excluded.middle_name, given_name = excluded.given_name, courtesy_name = excluded.courtesy_name, art_name = excluded.art_name, gender = excluded.gender, generation_num = excluded.generation_num, generation_char = excluded.generation_char, branch_name = excluded.branch_name, birth_date = excluded.birth_date, death_date = excluded.death_date, is_living = excluded.is_living, birth_place = excluded.birth_place, burial_place = excluded.burial_place, avatar_asset_hash = excluded.avatar_asset_hash, life_photo_hashes = excluded.life_photo_hashes, foreign_name1 = excluded.foreign_name1, foreign_name2 = excluded.foreign_name2, alias = excluded.alias, current_residence = excluded.current_residence, occupation = excluded.occupation, organization = excluded.organization, job_title = excluded.job_title, highest_education = excluded.highest_education, alma_mater = excluded.alma_mater, phone1 = excluded.phone1, phone2 = excluded.phone2, email1 = excluded.email1, email2 = excluded.email2, im_account1 = excluded.im_account1, im_account2 = excluded.im_account2, im_account3 = excluded.im_account3, social_url1 = excluded.social_url1, social_url2 = excluded.social_url2, blood_type = excluded.blood_type, religion = excluded.religion, notes = excluded.notes, bio_markdown = excluded.bio_markdown, custom_fields = excluded.custom_fields, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, device_id = excluded.device_id",
                params![
                    p.id,
                    p.surname,
                    p.middle_name,
                    p.given_name,
                    p.courtesy_name,
                    p.art_name,
                    p.gender.as_str(),
                    p.generation_num,
                    p.generation_char,
                    p.branch_name,
                    serialize_opt_date(&p.birth_date)?,
                    serialize_opt_date(&p.death_date)?,
                    if p.is_living { 1 } else { 0 },
                    p.birth_place,
                    p.burial_place,
                    p.avatar_asset_hash,
                    serde_json::to_string(&p.life_photo_hashes)?,
                    p.foreign_name1,
                    p.foreign_name2,
                    p.alias,
                    p.current_residence,
                    p.occupation,
                    p.organization,
                    p.job_title,
                    p.highest_education,
                    p.alma_mater,
                    p.phone1,
                    p.phone2,
                    p.email1,
                    p.email2,
                    p.im_account1,
                    p.im_account2,
                    p.im_account3,
                    p.social_url1,
                    p.social_url2,
                    p.blood_type,
                    p.religion,
                    p.notes,
                    p.bio_markdown,
                    serde_json::to_string(&p.custom_fields)?,
                    p.updated_at,
                    p.deleted_at,
                    p.device_id,
                ],
            )?;
            sync_person_fts(&tx, p)?;
        }

        for f in &snapshot.families {
            tx.execute(
                "INSERT INTO families (
                    id, partner1_id, partner2_id, union_type, start_date, end_date,
                    notes, updated_at, deleted_at, device_id
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(id) DO UPDATE SET
                    partner1_id = excluded.partner1_id, partner2_id = excluded.partner2_id,
                    union_type = excluded.union_type, start_date = excluded.start_date,
                    end_date = excluded.end_date, notes = excluded.notes,
                    updated_at = excluded.updated_at, deleted_at = excluded.deleted_at,
                    device_id = excluded.device_id",
                params![
                    f.id,
                    f.partner1_id,
                    f.partner2_id,
                    f.union_type.as_str(),
                    serialize_opt_date(&f.start_date)?,
                    serialize_opt_date(&f.end_date)?,
                    f.notes,
                    f.updated_at,
                    f.deleted_at,
                    f.device_id,
                ],
            )?;
        }

        for fc in &snapshot.family_children {
            upsert_family_child_tx(&tx, fc, false)?;
        }

        for ev in &snapshot.events {
            tx.execute(
                "INSERT INTO events (
                    id, person_id, family_id, event_type, title, event_date, place,
                    description, source_citation, updated_at, deleted_at, device_id
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 ON CONFLICT(id) DO UPDATE SET
                    person_id = excluded.person_id, family_id = excluded.family_id,
                    event_type = excluded.event_type, title = excluded.title,
                    event_date = excluded.event_date, place = excluded.place,
                    description = excluded.description, source_citation = excluded.source_citation,
                    updated_at = excluded.updated_at, deleted_at = excluded.deleted_at,
                    device_id = excluded.device_id",
                params![
                    ev.id,
                    ev.person_id,
                    ev.family_id,
                    ev.event_type,
                    ev.title,
                    serialize_opt_date(&ev.event_date)?,
                    ev.place,
                    ev.description,
                    ev.source_citation,
                    ev.updated_at,
                    ev.deleted_at,
                    ev.device_id,
                ],
            )?;
        }

        for m in &snapshot.media_assets {
            tx.execute(
                "INSERT INTO media_assets (
                    sha256, filename, mime_type, size_bytes, caption,
                    linked_person_ids, linked_event_ids, updated_at, device_id
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(sha256) DO UPDATE SET
                    filename = excluded.filename, mime_type = excluded.mime_type,
                    size_bytes = excluded.size_bytes, caption = excluded.caption,
                    linked_person_ids = excluded.linked_person_ids,
                    linked_event_ids = excluded.linked_event_ids,
                    updated_at = excluded.updated_at, device_id = excluded.device_id",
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

        // Update sync_base_state snapshot
        tx.execute("DELETE FROM sync_base_state", [])?;
        for (entity_key, (entity_type, payload_json, updated_at, deleted_at)) in base_map {
            tx.execute(
                "INSERT INTO sync_base_state (entity_key, entity_type, payload_json, updated_at, deleted_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![entity_key, entity_type, payload_json, updated_at, deleted_at],
            )?;
        }

        tx.commit()?;
        Ok(())
    }
}

#[derive(Debug, Clone)]
pub struct FullSyncSnapshot {
    pub meta: GenealogyMeta,
    pub persons: Vec<Person>,
    pub families: Vec<Family>,
    pub family_children: Vec<FamilyChild>,
    pub events: Vec<LifeEvent>,
    pub media_assets: Vec<MediaAsset>,
}

fn extract_snippet(person: &Person, query: &str) -> Option<String> {
    if let Some(ref m) = person.middle_name {
        if m.contains(query) {
            return Some(format!("中间名 {}", m));
        }
    }
    if let Some(ref c) = person.courtesy_name {
        if c.contains(query) {
            return Some(format!("字 {}", c));
        }
    }
    if let Some(ref a) = person.art_name {
        if a.contains(query) {
            return Some(format!("号 {}", a));
        }
    }
    if let Some(ref b) = person.branch_name {
        if b.contains(query) {
            return Some(b.clone());
        }
    }
    if let Some(ref p) = person.birth_place {
        if p.contains(query) {
            return Some(p.clone());
        }
    }
    if let Some(ref v) = person.foreign_name1 {
        if v.contains(query) {
            return Some(format!("外文名1 {}", v));
        }
    }
    if let Some(ref v) = person.foreign_name2 {
        if v.contains(query) {
            return Some(format!("外文名2 {}", v));
        }
    }
    if let Some(ref v) = person.alias {
        if v.contains(query) {
            return Some(format!("别名 {}", v));
        }
    }
    if let Some(ref v) = person.current_residence {
        if v.contains(query) {
            return Some(format!("现居地 {}", v));
        }
    }
    if let Some(ref v) = person.occupation {
        if v.contains(query) {
            return Some(format!("职业 {}", v));
        }
    }
    if let Some(ref v) = person.organization {
        if v.contains(query) {
            return Some(format!("单位 {}", v));
        }
    }
    if let Some(ref v) = person.job_title {
        if v.contains(query) {
            return Some(format!("职称 {}", v));
        }
    }
    if let Some(ref v) = person.highest_education {
        if v.contains(query) {
            return Some(format!("最高学历 {}", v));
        }
    }
    if let Some(ref v) = person.alma_mater {
        if v.contains(query) {
            return Some(format!("毕业院校 {}", v));
        }
    }
    if let Some(ref v) = person.phone1 {
        if v.contains(query) {
            return Some(format!("电话1 {}", v));
        }
    }
    if let Some(ref v) = person.phone2 {
        if v.contains(query) {
            return Some(format!("电话2 {}", v));
        }
    }
    if let Some(ref v) = person.email1 {
        if v.contains(query) {
            return Some(format!("电子信箱1 {}", v));
        }
    }
    if let Some(ref v) = person.email2 {
        if v.contains(query) {
            return Some(format!("电子信箱2 {}", v));
        }
    }
    if let Some(ref v) = person.im_account1 {
        if v.contains(query) {
            return Some(format!("即时通讯账号1 {}", v));
        }
    }
    if let Some(ref v) = person.im_account2 {
        if v.contains(query) {
            return Some(format!("即时通讯账号2 {}", v));
        }
    }
    if let Some(ref v) = person.im_account3 {
        if v.contains(query) {
            return Some(format!("即时通讯账号3 {}", v));
        }
    }
    if let Some(ref v) = person.social_url1 {
        if v.contains(query) {
            return Some(format!("社群网页1 {}", v));
        }
    }
    if let Some(ref v) = person.social_url2 {
        if v.contains(query) {
            return Some(format!("社群网页2 {}", v));
        }
    }
    if let Some(ref v) = person.blood_type {
        if v.contains(query) {
            return Some(format!("血型 {}", v));
        }
    }
    if let Some(ref v) = person.religion {
        if v.contains(query) {
            return Some(format!("宗教信仰 {}", v));
        }
    }
    if let Some(ref v) = person.notes {
        if v.contains(query) {
            return Some(format!("备注 {}", v));
        }
    }
    if let Some(pos) = person.bio_markdown.find(query) {
        let start = person.bio_markdown[..pos]
            .char_indices()
            .rev()
            .nth(10)
            .map(|(i, _)| i)
            .unwrap_or(0);
        let end = person.bio_markdown[pos..]
            .char_indices()
            .nth(28)
            .map(|(i, _)| pos + i)
            .unwrap_or(person.bio_markdown.len());
        return Some(format!("…{}…", &person.bio_markdown[start..end]));
    }
    None
}
