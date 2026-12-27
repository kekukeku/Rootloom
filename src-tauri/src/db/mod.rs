pub mod media;
pub mod migrations;
pub mod repository;
pub mod seed;
pub mod snapshot;

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{Connection, OptionalExtension};
use uuid::Uuid;

use crate::error::AppResult;
use crate::models::Person;

pub struct Database {
    pub(crate) conn: Mutex<Connection>,
    pub(crate) vault_dir: PathBuf,
    pub(crate) device_id: String,
    last_ts_us: AtomicI64,
}

impl Database {
    pub fn open(vault_dir: PathBuf) -> AppResult<Self> {
        let assets_dir = vault_dir.join("assets");
        fs::create_dir_all(&assets_dir)?;

        let db_path = vault_dir.join("rootloom.db");
        let conn = Connection::open(db_path)?;
        Self::init_connection(&conn)?;
        let device_id = Self::load_or_create_device_id(&conn)?;
        let last_ts = Self::load_max_timestamp(&conn)?;

        Ok(Self {
            conn: Mutex::new(conn),
            vault_dir,
            device_id,
            last_ts_us: AtomicI64::new(last_ts),
        })
    }

    #[cfg(test)]
    pub fn open_in_memory(temp_vault_dir: PathBuf) -> AppResult<Self> {
        fs::create_dir_all(temp_vault_dir.join("assets"))?;
        let conn = Connection::open_in_memory()?;
        Self::init_connection(&conn)?;
        let device_id = Self::load_or_create_device_id(&conn)?;
        let last_ts = Self::load_max_timestamp(&conn)?;

        Ok(Self {
            conn: Mutex::new(conn),
            vault_dir: temp_vault_dir,
            device_id,
            last_ts_us: AtomicI64::new(last_ts),
        })
    }

    fn init_connection(conn: &Connection) -> AppResult<()> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA synchronous = NORMAL;
             PRAGMA busy_timeout = 5000;",
        )?;
        migrations::run_migrations(conn)?;
        Ok(())
    }

    fn load_or_create_device_id(conn: &Connection) -> AppResult<String> {
        let existing: Option<String> = conn
            .query_row(
                "SELECT value FROM vault_state WHERE key = 'device_id'",
                [],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(id) = existing {
            return Ok(id);
        }

        let new_id = Uuid::now_v7().to_string();
        conn.execute(
            "INSERT INTO vault_state (key, value) VALUES ('device_id', ?1)",
            [&new_id],
        )?;
        Ok(new_id)
    }

    fn load_max_timestamp(conn: &Connection) -> AppResult<i64> {
        let max_ts: i64 = conn.query_row(
            "SELECT COALESCE(MAX(ts), 0) FROM (
                SELECT MAX(updated_at) AS ts FROM persons
                UNION ALL SELECT MAX(updated_at) FROM families
                UNION ALL SELECT MAX(updated_at) FROM events
                UNION ALL SELECT MAX(timestamp_us) FROM _sync_oplog
            )",
            [],
            |row| row.get(0),
        )?;
        Ok(max_ts)
    }

    pub fn next_timestamp_us(&self) -> i64 {
        let now = Utc::now().timestamp_micros();
        loop {
            let prev = self.last_ts_us.load(Ordering::Relaxed);
            let next = if now > prev { now } else { prev + 1 };
            if self
                .last_ts_us
                .compare_exchange(prev, next, Ordering::SeqCst, Ordering::Relaxed)
                .is_ok()
            {
                return next;
            }
        }
    }

    pub fn device_id(&self) -> &str {
        &self.device_id
    }

    pub fn assets_dir(&self) -> PathBuf {
        self.vault_dir.join("assets")
    }

    pub fn vault_dir(&self) -> &Path {
        &self.vault_dir
    }
}

/// Extract the generation character from a traditional Chinese generation poem
/// (字辈诗) after stripping punctuation and whitespace.
pub fn generation_char_for(poem: &str, offset: i32, gen_num: i32) -> Option<String> {
    let chars: Vec<char> = poem
        .chars()
        .filter(|c| !c.is_whitespace() && !is_poem_punctuation(*c))
        .collect();
    let idx = gen_num - offset;
    if idx < 0 {
        return None;
    }
    chars.get(idx as usize).map(|c| c.to_string())
}

fn is_poem_punctuation(c: char) -> bool {
    matches!(
        c,
        ',' | '.' | ';' | ':' | '，' | '。' | '；' | '：' | '、' | '！' | '？' | '!' | '?' | '·'
    )
}

fn is_cjk(c: char) -> bool {
    matches!(
        c as u32,
        0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x20000..=0x2A6DF
    )
}

/// Produce space-separated tokens containing original text plus CJK unigrams
/// and bigrams so SQLite FTS5 `unicode61` accurately finds Chinese substrings.
pub fn tokenize_for_fts(input: &str) -> String {
    let mut tokens: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for raw in input.split(|c: char| c.is_whitespace() || is_poem_punctuation(c)) {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_lowercase();
        if seen.insert(lower.clone()) {
            tokens.push(lower);
        }

        let chars: Vec<char> = trimmed.chars().collect();
        for (i, &c) in chars.iter().enumerate() {
            if is_cjk(c) {
                let uni = c.to_string();
                if seen.insert(uni.clone()) {
                    tokens.push(uni);
                }
                if i + 1 < chars.len() && is_cjk(chars[i + 1]) {
                    let bi = format!("{}{}", c, chars[i + 1]);
                    if seen.insert(bi.clone()) {
                        tokens.push(bi);
                    }
                }
            }
        }
    }

    tokens.join(" ")
}

pub fn build_person_fts_text(person: &Person) -> String {
    let mut parts: Vec<String> = vec![
        person.full_name(),
        person.surname.clone(),
        person.given_name.clone(),
    ];
    if let Some(ref v) = person.courtesy_name {
        parts.push(v.clone());
    }
    if let Some(ref v) = person.art_name {
        parts.push(v.clone());
    }
    if let Some(ref v) = person.generation_char {
        parts.push(v.clone());
    }
    if let Some(ref v) = person.branch_name {
        parts.push(v.clone());
    }
    if let Some(ref v) = person.birth_place {
        parts.push(v.clone());
    }
    if let Some(ref v) = person.burial_place {
        parts.push(v.clone());
    }
    if let Some(ref d) = person.birth_date {
        if let Some(ref raw) = d.raw_text {
            parts.push(raw.clone());
        }
        if let Some(y) = d.year {
            parts.push(y.to_string());
        }
    }
    if let Some(ref d) = person.death_date {
        if let Some(ref raw) = d.raw_text {
            parts.push(raw.clone());
        }
        if let Some(y) = d.year {
            parts.push(y.to_string());
        }
    }
    if !person.bio_markdown.is_empty() {
        parts.push(person.bio_markdown.clone());
    }

    tokenize_for_fts(&parts.join(" "))
}

pub fn build_fts_query(query: &str) -> String {
    let mut terms: Vec<String> = Vec::new();
    for raw in query.split_whitespace() {
        let cleaned: String = raw
            .chars()
            .filter(|c| !matches!(c, '"' | '\'' | '*' | '(' | ')' | ':' | '^' | '-'))
            .collect();
        if cleaned.is_empty() {
            continue;
        }
        let chars: Vec<char> = cleaned.chars().collect();
        if chars.iter().any(|c| is_cjk(*c)) && chars.len() > 2 {
            // Match consecutive CJK bigrams so multi-char queries match precisely
            for i in 0..chars.len() - 1 {
                if is_cjk(chars[i]) && is_cjk(chars[i + 1]) {
                    terms.push(format!("\"{}{}\"", chars[i], chars[i + 1]));
                }
            }
            if terms.is_empty() {
                terms.push(format!("\"{}\"", cleaned));
            }
        } else if chars.iter().all(|c| is_cjk(*c)) {
            terms.push(format!("\"{}\"", cleaned));
        } else {
            terms.push(format!("{}*", cleaned.to_lowercase()));
        }
    }
    terms.join(" AND ")
}
