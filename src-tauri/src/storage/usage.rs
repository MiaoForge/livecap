use super::{STORAGE_ERROR, Storage, json_column};
use crate::{
    records::{SessionMode, UsageEntry},
    usage::Snapshot,
};
use rusqlite::params;

impl Storage {
    pub fn save_subtitle_usage(
        &self,
        created_at: &str,
        usage: Snapshot,
    ) -> Result<(), String> {
        let usage = serde_json::to_string(&usage).map_err(|_| STORAGE_ERROR)?;
        self.connection()?
            .execute(
                "INSERT INTO subtitle_usage (created_at, usage) VALUES (?1, ?2)",
                params![created_at, usage],
            )
            .map_err(|_| STORAGE_ERROR)?;
        Ok(())
    }

    pub fn list_usage(&self) -> Result<Vec<UsageEntry>, String> {
        let connection = self.connection()?;
        let mut query = connection
            .prepare(
                "SELECT id, created_at, usage, 'subtitle' FROM subtitle_usage
                 UNION ALL SELECT id, created_at, usage, 'deleted_meeting' FROM deleted_record_usage
                 UNION ALL SELECT id, created_at, usage, 'meeting' FROM records WHERE usage IS NOT NULL
                 UNION ALL SELECT -t.id, t.created_at, e.usage, 'meeting' FROM transcripts t
                    JOIN legacy_record_edits e ON e.id = t.id WHERE e.usage IS NOT NULL
                 ORDER BY created_at DESC, id DESC",
            )
            .map_err(|_| STORAGE_ERROR)?;
        query
            .query_map([], |row| {
                let id: i64 = row.get(0)?;
                let mode = row.get::<_, String>(3)?;
                Ok(UsageEntry {
                    id: format!("{mode}-{id}"),
                    record_id: (mode == "meeting").then_some(id),
                    mode: if mode == "meeting" || mode == "deleted_meeting" {
                        SessionMode::Meeting
                    } else {
                        SessionMode::Subtitle
                    },
                    created_at: row.get(1)?,
                    usage: json_column(row, 2)?
                        .ok_or(rusqlite::Error::InvalidQuery)?,
                })
            })
            .map_err(|_| STORAGE_ERROR)?
            .collect::<rusqlite::Result<_>>()
            .map_err(|_| STORAGE_ERROR.into())
    }
}
