mod analysis;
mod knowledge;
mod records;
mod recovery;
mod search;
mod settings;
mod usage;

#[cfg(test)]
mod tests;

pub use knowledge::KnowledgeUsageEntry;
pub use recovery::RecoveryReport;
pub use settings::Settings;

use rusqlite::Connection;
use std::{
    path::Path,
    sync::{Mutex, MutexGuard},
};

pub struct Storage(Mutex<Connection>);

pub(super) const STORAGE_ERROR: &str = "无法读取或写入本地数据。";
const SCHEMA_VERSION: i64 = 1;

impl Storage {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        Self::initialize(Connection::open(path)?)
    }

    pub(super) fn initialize(connection: Connection) -> rusqlite::Result<Self> {
        connection.execute_batch(
            "PRAGMA journal_mode = WAL;
            PRAGMA busy_timeout = 5000;
            PRAGMA secure_delete = ON;
            CREATE TABLE IF NOT EXISTS settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS transcripts (
                id INTEGER PRIMARY KEY,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                content TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS knowledge_cache (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS knowledge_libraries (
                id TEXT PRIMARY KEY,
                domain TEXT NOT NULL,
                focus TEXT NOT NULL,
                data TEXT NOT NULL,
                UNIQUE(domain, focus)
            );
            CREATE TABLE IF NOT EXISTS knowledge_usage (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                domain TEXT NOT NULL,
                created_at TEXT NOT NULL,
                usage TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS pending_audio_deletions (
                name TEXT PRIMARY KEY
            );
            CREATE TABLE IF NOT EXISTS pending_meetings (
                id TEXT PRIMARY KEY,
                created_at TEXT NOT NULL,
                provider TEXT NOT NULL,
                language TEXT NOT NULL,
                rate INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                created_at TEXT NOT NULL,
                duration_ms INTEGER NOT NULL,
                provider TEXT NOT NULL,
                audio_file TEXT,
                error TEXT,
                usage TEXT,
                notes TEXT NOT NULL DEFAULT '',
                transcript_text TEXT,
                events TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS legacy_record_edits (
                id INTEGER PRIMARY KEY,
                title TEXT,
                notes TEXT,
                transcript_text TEXT,
                usage TEXT
            );
            CREATE TABLE IF NOT EXISTS deleted_record_usage (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                usage TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS subtitle_usage (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                usage TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS record_insights (
                record_id INTEGER PRIMARY KEY,
                target_language TEXT NOT NULL,
                timeline TEXT
            );
            CREATE TABLE IF NOT EXISTS record_diagrams (
                record_id INTEGER PRIMARY KEY,
                data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS record_note_sources (
                record_id INTEGER PRIMARY KEY,
                data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS record_analysis (
                record_id INTEGER PRIMARY KEY,
                state TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS record_drafts (
                record_id INTEGER PRIMARY KEY,
                notes TEXT,
                transcript TEXT
            );
            CREATE TABLE IF NOT EXISTS record_transcript_times (
                record_id INTEGER PRIMARY KEY,
                data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS record_segment_edits (
                record_id INTEGER PRIMARY KEY,
                data TEXT NOT NULL
            );",
        )?;
        migrate(&connection)?;
        Ok(Self(Mutex::new(connection)))
    }

    pub(super) fn connection(
        &self,
    ) -> Result<MutexGuard<'_, Connection>, String> {
        self.0.lock().map_err(|_| STORAGE_ERROR.into())
    }
}

fn migrate(connection: &Connection) -> rusqlite::Result<()> {
    let version: i64 =
        connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version < 1 {
        connection.execute_batch(
            "INSERT OR IGNORE INTO knowledge_libraries (id, domain, focus, data)
                SELECT 'legacy-' || lower(hex(randomblob(16))),
                    json_extract(data, '$.domain'),
                    coalesce(json_extract(data, '$.focus'), ''),
                    data
                FROM knowledge_cache
                WHERE CASE WHEN json_valid(data) THEN json_type(data, '$.domain') = 'text' ELSE 0 END;
            INSERT INTO knowledge_usage (domain, created_at, usage)
                SELECT json_extract(data, '$.domain'),
                       json_extract(data, '$.updatedAt'),
                       json_extract(data, '$.usage')
                FROM knowledge_cache
                WHERE NOT EXISTS (SELECT 1 FROM knowledge_usage)
                    AND CASE WHEN json_valid(data) THEN
                        json_type(data, '$.domain') = 'text'
                        AND json_type(data, '$.updatedAt') = 'text'
                        AND json_type(data, '$.usage') = 'object'
                    ELSE 0 END;
            CREATE INDEX IF NOT EXISTS idx_records_created_at ON records(created_at DESC, id DESC);
            CREATE INDEX IF NOT EXISTS idx_knowledge_usage_created_at ON knowledge_usage(created_at DESC, id DESC);
            CREATE INDEX IF NOT EXISTS idx_subtitle_usage_created_at ON subtitle_usage(created_at DESC, id DESC);
            CREATE INDEX IF NOT EXISTS idx_deleted_record_usage_created_at ON deleted_record_usage(created_at DESC, id DESC);",
        )?;
        connection.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    }
    Ok(())
}

pub(super) fn json_column<T: serde::de::DeserializeOwned>(
    row: &rusqlite::Row<'_>,
    column: usize,
) -> rusqlite::Result<Option<T>> {
    row.get::<_, Option<String>>(column)?
        .map(|value| {
            serde_json::from_str(&value).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    column,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })
        })
        .transpose()
}
