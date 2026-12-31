use rusqlite::Connection;

use crate::error::AppResult;

const MIGRATION_V1: &str = r#"
CREATE TABLE IF NOT EXISTS vault_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS persons (
    id TEXT PRIMARY KEY,
    surname TEXT NOT NULL DEFAULT '',
    given_name TEXT NOT NULL DEFAULT '',
    courtesy_name TEXT,
    art_name TEXT,
    gender TEXT NOT NULL DEFAULT 'U' CHECK (gender IN ('M', 'F', 'O', 'U')),
    generation_num INTEGER,
    generation_char TEXT,
    branch_name TEXT,
    birth_date TEXT,
    death_date TEXT,
    is_living INTEGER NOT NULL DEFAULT 1,
    birth_place TEXT,
    burial_place TEXT,
    avatar_asset_hash TEXT,
    bio_markdown TEXT NOT NULL DEFAULT '',
    custom_fields TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    device_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_persons_deleted_at ON persons(deleted_at);
CREATE INDEX IF NOT EXISTS idx_persons_generation_num ON persons(generation_num);
CREATE INDEX IF NOT EXISTS idx_persons_branch_name ON persons(branch_name);

CREATE TABLE IF NOT EXISTS families (
    id TEXT PRIMARY KEY,
    partner1_id TEXT REFERENCES persons(id),
    partner2_id TEXT REFERENCES persons(id),
    union_type TEXT NOT NULL DEFAULT 'marriage' CHECK (union_type IN ('marriage', 'partnership', 'divorced', 'widowed')),
    start_date TEXT,
    end_date TEXT,
    notes TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    device_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_families_deleted_at ON families(deleted_at);
CREATE INDEX IF NOT EXISTS idx_families_partner1 ON families(partner1_id);
CREATE INDEX IF NOT EXISTS idx_families_partner2 ON families(partner2_id);

CREATE TABLE IF NOT EXISTS family_children (
    family_id TEXT NOT NULL REFERENCES families(id),
    child_id TEXT NOT NULL REFERENCES persons(id),
    relation_type TEXT NOT NULL DEFAULT 'biological' CHECK (relation_type IN ('biological', 'adopted', 'heir_in', 'heir_out', 'step')),
    birth_order INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    device_id TEXT NOT NULL,
    PRIMARY KEY (family_id, child_id)
);

CREATE INDEX IF NOT EXISTS idx_family_children_child_id ON family_children(child_id);
CREATE INDEX IF NOT EXISTS idx_family_children_deleted_at ON family_children(deleted_at);

CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    person_id TEXT REFERENCES persons(id),
    family_id TEXT REFERENCES families(id),
    event_type TEXT NOT NULL,
    title TEXT NOT NULL,
    event_date TEXT,
    place TEXT,
    description TEXT NOT NULL DEFAULT '',
    source_citation TEXT,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    device_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_person_id ON events(person_id);
CREATE INDEX IF NOT EXISTS idx_events_family_id ON events(family_id);
CREATE INDEX IF NOT EXISTS idx_events_deleted_at ON events(deleted_at);

CREATE TABLE IF NOT EXISTS media_assets (
    sha256 TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    caption TEXT,
    linked_person_ids TEXT NOT NULL DEFAULT '[]',
    linked_event_ids TEXT NOT NULL DEFAULT '[]',
    updated_at INTEGER NOT NULL,
    device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS genealogy_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    family_name TEXT NOT NULL DEFAULT '',
    hall_name TEXT NOT NULL DEFAULT '',
    ancestral_home TEXT NOT NULL DEFAULT '',
    generation_poem TEXT NOT NULL DEFAULT '',
    generation_offset INTEGER NOT NULL DEFAULT 1,
    notes TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL,
    device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS _sync_oplog (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('create', 'update', 'delete')),
    changed_fields TEXT NOT NULL DEFAULT '[]',
    timestamp_us INTEGER NOT NULL,
    device_id TEXT NOT NULL,
    synced INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_sync_oplog_synced ON _sync_oplog(synced, seq);

CREATE VIRTUAL TABLE IF NOT EXISTS persons_fts USING fts5(
    person_id UNINDEXED,
    search_text,
    tokenize='unicode61'
);
"#;

const MIGRATION_V2: &str = r#"
CREATE TABLE IF NOT EXISTS sync_base_state (
    entity_key TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
);
"#;

const MIGRATION_V3: &str = r#"
ALTER TABLE persons ADD COLUMN foreign_name1 TEXT;
ALTER TABLE persons ADD COLUMN foreign_name2 TEXT;
ALTER TABLE persons ADD COLUMN alias TEXT;
ALTER TABLE persons ADD COLUMN current_residence TEXT;
ALTER TABLE persons ADD COLUMN occupation TEXT;
ALTER TABLE persons ADD COLUMN organization TEXT;
ALTER TABLE persons ADD COLUMN job_title TEXT;
ALTER TABLE persons ADD COLUMN highest_education TEXT;
ALTER TABLE persons ADD COLUMN alma_mater TEXT;
ALTER TABLE persons ADD COLUMN phone1 TEXT;
ALTER TABLE persons ADD COLUMN phone2 TEXT;
ALTER TABLE persons ADD COLUMN email1 TEXT;
ALTER TABLE persons ADD COLUMN email2 TEXT;
ALTER TABLE persons ADD COLUMN im_account1 TEXT;
ALTER TABLE persons ADD COLUMN im_account2 TEXT;
ALTER TABLE persons ADD COLUMN im_account3 TEXT;
ALTER TABLE persons ADD COLUMN social_url1 TEXT;
ALTER TABLE persons ADD COLUMN social_url2 TEXT;
ALTER TABLE persons ADD COLUMN blood_type TEXT;
ALTER TABLE persons ADD COLUMN religion TEXT;
ALTER TABLE persons ADD COLUMN notes TEXT;
"#;

const MIGRATION_V4: &str = r#"
ALTER TABLE persons ADD COLUMN middle_name TEXT;
ALTER TABLE persons ADD COLUMN life_photo_hashes TEXT NOT NULL DEFAULT '[]';
"#;

pub fn run_migrations(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            applied_at INTEGER NOT NULL
        );",
    )?;

    let current_version: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |row| row.get(0),
    )?;

    if current_version < 1 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(MIGRATION_V1)?;
        let now_us = chrono::Utc::now().timestamp_micros();
        tx.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?1)",
            [now_us],
        )?;
        tx.commit()?;
    }

    if current_version < 2 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(MIGRATION_V2)?;
        let now_us = chrono::Utc::now().timestamp_micros();
        tx.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?1)",
            [now_us],
        )?;
        tx.commit()?;
    }

    if current_version < 3 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(MIGRATION_V3)?;
        let now_us = chrono::Utc::now().timestamp_micros();
        tx.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (3, ?1)",
            [now_us],
        )?;
        tx.commit()?;
    }

    if current_version < 4 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(MIGRATION_V4)?;
        let now_us = chrono::Utc::now().timestamp_micros();
        tx.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (4, ?1)",
            [now_us],
        )?;
        tx.commit()?;
    }

    Ok(())
}
