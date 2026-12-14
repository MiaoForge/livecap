use super::{STORAGE_ERROR, Storage, json_column};
use crate::{
    language::Language,
    records::{
        NewRecord, RecordDetail, RecordDraft, RecordInsights, RecordListItem,
        RecordPatch, RecordStatus, RecordSummary,
    },
    transcript::Provider,
    usage::{Snapshot, Tokens},
};
use rusqlite::{Connection, OptionalExtension, params};
use std::path::Path;

#[cfg(test)]
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    pub id: i64,
    pub created_at: String,
    pub content: String,
}

impl Storage {
    pub fn record_timestamp(&self) -> Result<String, String> {
        self.connection()?
            .query_row(
                "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
                [],
                |row| row.get(0),
            )
            .map_err(|_| STORAGE_ERROR.into())
    }

    #[cfg(test)]
    pub fn save_record(&self, record: NewRecord) -> Result<i64, String> {
        self.archive_record(record, None)
    }

    pub fn archive_record(
        &self,
        record: NewRecord,
        pending: Option<uuid::Uuid>,
    ) -> Result<i64, String> {
        let title = record
            .events
            .iter()
            .flat_map(|event| &event.tokens)
            .filter(|token| {
                token.is_final
                    && token.translation_source.is_none()
                    && !token.text.trim().is_empty()
            })
            .flat_map(|token| token.text.chars())
            .take(64)
            .collect::<String>();
        let title = if title.is_empty() {
            "未命名会议"
        } else {
            &title
        };
        let events =
            serde_json::to_string(&record.events).map_err(|_| STORAGE_ERROR)?;
        let usage = record
            .usage
            .map(|usage| serde_json::to_string(&usage))
            .transpose()
            .map_err(|_| STORAGE_ERROR)?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction().map_err(|_| STORAGE_ERROR)?;
        transaction
            .execute(
                "INSERT INTO records (title, created_at, duration_ms, provider, audio_file, error, usage, events)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    title,
                    record.created_at,
                    record.audio.as_ref().map_or(0, |audio| audio.duration_ms as i64),
                    match record.provider {
                        Provider::Openai => "openai",
                        Provider::Soniox => "soniox",
                    },
                    record.audio.map(|audio| audio.file_name),
                    record.error,
                    usage,
                    events,
                ],
            )
            .map_err(|_| STORAGE_ERROR)?;
        let id = transaction.last_insert_rowid();
        let language = serde_json::to_string(&record.target_language)
            .map_err(|_| STORAGE_ERROR)?;
        transaction
            .execute(
                "INSERT INTO record_insights (record_id, target_language) VALUES (?1, ?2)",
                params![id, language],
            )
            .map_err(|_| STORAGE_ERROR)?;
        if let Some(id) = pending
            && transaction
                .execute(
                    "DELETE FROM pending_meetings WHERE id = ?1",
                    [id.to_string()],
                )
                .map_err(|_| STORAGE_ERROR)?
                != 1
        {
            return Err(STORAGE_ERROR.into());
        }
        transaction.commit().map_err(|_| STORAGE_ERROR)?;
        Ok(id)
    }

    pub fn list_records(&self) -> Result<Vec<RecordListItem>, String> {
        let connection = self.connection()?;
        // Search spans the whole archive. Keep transcripts and usage JSON
        // out of the index, including for legacy text-only records.
        let mut query = connection
            .prepare(
                "SELECT id, title, created_at, duration_ms,
                        audio_file IS NOT NULL, error IS NOT NULL,
                        (SELECT state FROM record_analysis WHERE record_id=records.id)
                 FROM records
                 UNION ALL
                 SELECT -t.id, COALESCE(e.title, '已保存字幕'),
                        t.created_at, 0, 0, 0,
                        (SELECT state FROM record_analysis WHERE record_id=-t.id)
                 FROM transcripts t
                 LEFT JOIN legacy_record_edits e ON e.id = t.id
                 ORDER BY created_at DESC, id DESC",
            )
            .map_err(|_| STORAGE_ERROR)?;
        query
            .query_map([], |row| {
                Ok(RecordListItem {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    created_at: row.get(2)?,
                    duration_ms: row.get::<_, i64>(3)?.max(0) as u64,
                    audio_available: row.get(4)?,
                    analysis_state: row.get(6)?,
                    status: if row.get(5)? {
                        RecordStatus::Partial
                    } else {
                        RecordStatus::Complete
                    },
                })
            })
            .map_err(|_| STORAGE_ERROR)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| STORAGE_ERROR.into())
    }

    pub fn get_record(&self, id: i64) -> Result<RecordDetail, String> {
        let connection = self.connection()?;
        read_record(&connection, id)
    }

    pub fn save_draft(
        &self,
        id: i64,
        draft: RecordDraft,
    ) -> Result<(), String> {
        if draft.notes.as_ref().is_some_and(|s| s.len() > 1024 * 1024)
            || draft
                .transcript_text
                .as_ref()
                .is_some_and(|s| s.len() > 4 * 1024 * 1024)
        {
            return Err("草稿超过可保存的长度。".into());
        }
        let connection = self.connection()?;
        if draft.notes.is_none() && draft.transcript_text.is_none() {
            connection
                .execute("DELETE FROM record_drafts WHERE record_id=?1", [id])
                .map_err(|_| STORAGE_ERROR)?;
        } else {
            let written = connection
                .execute(
                    "INSERT OR REPLACE INTO record_drafts
                 SELECT ?1,?2,?3 WHERE
                 EXISTS (SELECT 1 FROM records WHERE id=?1) OR
                 EXISTS (SELECT 1 FROM transcripts WHERE id=-?1)",
                    params![id, draft.notes, draft.transcript_text],
                )
                .map_err(|_| STORAGE_ERROR)?;
            if written == 0 {
                return Err("记录不存在。".into());
            }
        }
        Ok(())
    }

    pub fn update_record(
        &self,
        id: i64,
        mut patch: RecordPatch,
    ) -> Result<RecordDetail, String> {
        patch.validate()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction().map_err(|_| STORAGE_ERROR)?;
        if patch.transcript_text.is_some() {
            let previous = read_record(&transaction, id)?;
            transaction.execute(
                "UPDATE record_analysis SET state='stale'
                 WHERE record_id=?1 AND state IN ('complete','timeline','provisional')",
                [id]
            ).map_err(|_|STORAGE_ERROR)?;
            // A later free-form rewrite invalidates the paragraph mapping.
            transaction
                .execute(
                    "DELETE FROM record_transcript_times WHERE record_id=?1",
                    [id],
                )
                .map_err(|_| STORAGE_ERROR)?;
            if let Some(times) = patch.transcript_times {
                let data =
                    serde_json::to_string(&times).map_err(|_| STORAGE_ERROR)?;
                transaction
                    .execute(
                        "INSERT INTO record_transcript_times VALUES (?1,?2)",
                        params![id, data],
                    )
                    .map_err(|_| STORAGE_ERROR)?;
            }
            if !previous.notes.is_empty() {
                let data = serde_json::to_string(&previous.note_sources)
                    .map_err(|_| STORAGE_ERROR)?;
                transaction
                    .execute(
                        "INSERT OR IGNORE INTO record_note_sources (record_id, data) VALUES (?1, ?2)",
                        params![id, data],
                    )
                    .map_err(|_| STORAGE_ERROR)?;
            }
        }
        if id < 0 {
            let legacy_id = id.checked_neg().ok_or("记录不存在。")?;
            let changed = transaction
                .execute(
                    "INSERT INTO legacy_record_edits (id, title, notes, transcript_text)
                     SELECT id, ?2, ?3, ?4 FROM transcripts WHERE id = ?1
                     ON CONFLICT(id) DO UPDATE SET
                         title = coalesce(excluded.title, title),
                         notes = coalesce(excluded.notes, notes),
                         transcript_text = coalesce(excluded.transcript_text, transcript_text)",
                    params![legacy_id, patch.title, patch.notes, patch.transcript_text],
                )
                .map_err(|_| STORAGE_ERROR)?;
            if changed == 0 {
                return Err("记录不存在。".into());
            }
        } else {
            let changed = transaction
                .execute(
                    "UPDATE records SET title = coalesce(?2, title), notes = coalesce(?3, notes),
                     transcript_text = coalesce(?4, transcript_text) WHERE id = ?1",
                    params![id, patch.title, patch.notes, patch.transcript_text],
                )
                .map_err(|_| STORAGE_ERROR)?;
            if changed == 0 {
                return Err("记录不存在。".into());
            }
        }
        if patch.notes.is_some() || patch.transcript_text.is_some() {
            transaction
                .execute(
                    "UPDATE record_drafts SET
                 notes=CASE WHEN ?2 THEN NULL ELSE notes END,
                 transcript=CASE WHEN ?3 THEN NULL ELSE transcript END
                 WHERE record_id=?1",
                    params![
                        id,
                        patch.notes.is_some(),
                        patch.transcript_text.is_some()
                    ],
                )
                .map_err(|_| STORAGE_ERROR)?;
        }
        if let Some(edits) = patch.segment_edits {
            let data =
                serde_json::to_string(&edits).map_err(|_| STORAGE_ERROR)?;
            transaction
                .execute(
                    "INSERT INTO record_segment_edits (record_id, data) VALUES (?1, ?2)
                     ON CONFLICT(record_id) DO UPDATE SET data = excluded.data",
                    params![id, data],
                )
                .map_err(|_| STORAGE_ERROR)?;
        }
        let record = read_record(&transaction, id)?;
        transaction.commit().map_err(|_| STORAGE_ERROR)?;
        Ok(record)
    }

    pub fn record_audio_file(&self, id: i64) -> Result<String, String> {
        let file: Option<String> = self
            .connection()?
            .query_row(
                "SELECT audio_file FROM records WHERE id = ?1",
                [id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| STORAGE_ERROR)?
            .flatten();
        file.ok_or("该记录没有录音。".into())
    }

    pub fn save_live_record_summary(
        &self,
        id: i64,
        summary: &RecordInsights,
        source_times: &[Option<u64>],
        language: Language,
    ) -> Result<(), String> {
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction().map_err(|_| STORAGE_ERROR)?;
        let updated = transaction
            .execute(
                "UPDATE records SET title = ?2, notes = ?3
                 WHERE id = ?1 AND notes = '' AND transcript_text IS NULL",
                params![
                    id,
                    summary.title,
                    summary.notes.as_deref().unwrap_or_default()
                ],
            )
            .map_err(|_| STORAGE_ERROR)?;
        if updated != 0 {
            super::analysis::set_state(&transaction, id, "provisional")?;
            write_record_insights(
                &transaction,
                id,
                summary,
                language,
                source_times,
            )?;
        }
        transaction.commit().map_err(|_| STORAGE_ERROR)?;
        Ok(())
    }

    pub fn save_record_analysis(
        &self,
        id: i64,
        generated: Option<(&RecordDetail, &RecordInsights, Language)>,
        tokens: Option<Tokens>,
    ) -> Result<RecordDetail, String> {
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction().map_err(|_| STORAGE_ERROR)?;
        let record = read_record(&transaction, id)?;
        let mut usage = record.summary.usage.unwrap_or_else(|| {
            Snapshot::for_record_analysis(id, record.summary.provider)
        });
        usage.add_analysis(tokens);
        let data = serde_json::to_string(&usage).map_err(|_| STORAGE_ERROR)?;
        let conflict = generated.is_some_and(|(previous, _, _)| {
            record.notes != previous.notes
                || record.transcript_text != previous.transcript_text
        });
        let accepted = generated.filter(|_| !conflict);
        let notes = accepted.and_then(|(_, next, _)| next.notes.as_deref());
        let title = accepted.and_then(|(previous, next, _)| {
            (record.summary.title == previous.summary.title)
                .then_some(next.title.as_str())
        });
        if id < 0 {
            transaction
                .execute(
                    "INSERT INTO legacy_record_edits (id, title, notes, usage) VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(id) DO UPDATE SET
                         title = coalesce(excluded.title, title),
                         notes = coalesce(excluded.notes, notes),
                         usage = excluded.usage",
                    params![-id, title, notes, data],
                )
                .map_err(|_| STORAGE_ERROR)?;
        } else {
            transaction
                .execute(
                    "UPDATE records SET title = coalesce(?2, title), notes = coalesce(?3, notes), usage = ?4 WHERE id = ?1",
                    params![id, title, notes, data],
                )
                .map_err(|_| STORAGE_ERROR)?;
        }
        if let Some((previous, next, language)) = accepted {
            super::analysis::set_state(
                &transaction,
                id,
                if next.notes.is_some() {
                    "complete"
                } else {
                    "timeline"
                },
            )?;
            let times = crate::record_ai::Input::from_record(previous)
                .map(|input| input.source_times())
                .unwrap_or_default();
            write_record_insights(&transaction, id, next, language, &times)?;
        }
        transaction.commit().map_err(|_| STORAGE_ERROR)?;
        if conflict {
            return Err("整理期间纪要或原文已被编辑，已保留你的修改。".into());
        }
        read_record(&connection, id)
    }

    pub fn delete_record(
        &self,
        id: i64,
        directory: &Path,
    ) -> Result<bool, String> {
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction().map_err(|_| STORAGE_ERROR)?;
        let record = read_record(&transaction, id)?;
        if let Some(usage) = record.summary.usage {
            transaction
                .execute(
                    "INSERT INTO deleted_record_usage (created_at, usage) VALUES (?1, ?2)",
                    params![
                        record.summary.created_at,
                        serde_json::to_string(&usage).map_err(|_| STORAGE_ERROR)?
                    ],
                )
                .map_err(|_| STORAGE_ERROR)?;
        }
        for table in [
            "record_insights",
            "record_note_sources",
            "record_diagrams",
            "record_segment_edits",
            "record_transcript_times",
            "record_drafts",
            "record_analysis",
        ] {
            transaction
                .execute(
                    &format!("DELETE FROM {table} WHERE record_id = ?1"),
                    [id],
                )
                .map_err(|_| STORAGE_ERROR)?;
        }
        let mut queued = None;
        if id < 0 {
            let legacy_id = id.checked_neg().ok_or("记录不存在。")?;
            transaction
                .execute(
                    "DELETE FROM legacy_record_edits WHERE id = ?1",
                    [legacy_id],
                )
                .map_err(|_| STORAGE_ERROR)?;
            transaction
                .execute("DELETE FROM transcripts WHERE id = ?1", [legacy_id])
                .map_err(|_| STORAGE_ERROR)?;
        } else {
            let audio: Option<String> = transaction
                .query_row(
                    "SELECT audio_file FROM records WHERE id = ?1",
                    [id],
                    |row| row.get(0),
                )
                .map_err(|_| STORAGE_ERROR)?;
            transaction
                .execute("DELETE FROM records WHERE id = ?1", [id])
                .map_err(|_| STORAGE_ERROR)?;
            if let Some(name) = audio {
                crate::records::wav_id(&name).ok_or("无效录音文件名。")?;
                transaction.execute(
                    "INSERT OR IGNORE INTO pending_audio_deletions VALUES (?1)",
                    [&name],
                ).map_err(|_| STORAGE_ERROR)?;
                queued = Some(name);
            }
        }
        transaction.commit().map_err(|_| STORAGE_ERROR)?;
        drop(connection);
        Ok(queued.is_some_and(|name| {
            self.remove_queued_audio(directory, &name).is_err()
        }))
    }

    #[cfg(test)]
    pub fn save_transcript(&self, content: &str) -> Result<i64, String> {
        if content.trim().is_empty() {
            return Err("当前没有可保存的字幕。".into());
        }
        if content.len() > 4 * 1024 * 1024 {
            return Err("字幕内容超过 4 MB。".into());
        }
        let connection = self.connection()?;
        connection
            .execute("INSERT INTO transcripts (content) VALUES (?1)", [content])
            .map_err(|_| STORAGE_ERROR)?;
        Ok(connection.last_insert_rowid())
    }

    #[cfg(test)]
    pub fn list_transcripts(&self) -> Result<Vec<Transcript>, String> {
        let connection = self.connection()?;
        let mut query = connection
            .prepare("SELECT id, created_at, content FROM transcripts ORDER BY id DESC LIMIT 50")
            .map_err(|_| STORAGE_ERROR)?;
        query
            .query_map([], |row| {
                Ok(Transcript {
                    id: row.get(0)?,
                    created_at: row.get(1)?,
                    content: row.get(2)?,
                })
            })
            .map_err(|_| STORAGE_ERROR)?
            .collect::<rusqlite::Result<_>>()
            .map_err(|_| STORAGE_ERROR.into())
    }

    #[cfg(test)]
    pub fn delete_transcript(&self, id: i64) -> Result<(), String> {
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction().map_err(|_| STORAGE_ERROR)?;
        for table in [
            "record_segment_edits",
            "record_transcript_times",
            "record_drafts",
            "record_analysis",
            "record_insights",
            "record_note_sources",
            "record_diagrams",
        ] {
            transaction
                .execute(
                    &format!("DELETE FROM {table} WHERE record_id = -?1"),
                    [id],
                )
                .map_err(|_| STORAGE_ERROR)?;
        }
        transaction
            .execute("DELETE FROM legacy_record_edits WHERE id = ?1", [id])
            .map_err(|_| STORAGE_ERROR)?;
        transaction
            .execute("DELETE FROM transcripts WHERE id = ?1", params![id])
            .map_err(|_| STORAGE_ERROR)?;
        transaction.commit().map_err(|_| STORAGE_ERROR)?;
        Ok(())
    }
}

fn write_record_insights(
    connection: &Connection,
    id: i64,
    next: &RecordInsights,
    language: Language,
    source_times: &[Option<u64>],
) -> Result<(), String> {
    if next.notes.is_some() {
        let data =
            serde_json::to_string(source_times).map_err(|_| STORAGE_ERROR)?;
        connection
            .execute(
                "INSERT INTO record_note_sources (record_id, data) VALUES (?1, ?2)
                 ON CONFLICT(record_id) DO UPDATE SET data = excluded.data",
                params![id, data],
            )
            .map_err(|_| STORAGE_ERROR)?;
    }
    let language =
        serde_json::to_string(&language).map_err(|_| STORAGE_ERROR)?;
    let timeline =
        serde_json::to_string(&next.timeline).map_err(|_| STORAGE_ERROR)?;
    connection
        .execute(
            "INSERT INTO record_insights (record_id, target_language, timeline) VALUES (?1, ?2, ?3)
             ON CONFLICT(record_id) DO UPDATE SET timeline = excluded.timeline",
            params![id, language, timeline],
        )
        .map_err(|_| STORAGE_ERROR)?;
    if let Some(diagram) = &next.diagram {
        let data = serde_json::to_string(diagram).map_err(|_| STORAGE_ERROR)?;
        connection
            .execute(
                "INSERT INTO record_diagrams (record_id, data) VALUES (?1, ?2)
                 ON CONFLICT(record_id) DO UPDATE SET data = excluded.data",
                params![id, data],
            )
            .map_err(|_| STORAGE_ERROR)?;
    } else {
        connection
            .execute("DELETE FROM record_diagrams WHERE record_id = ?1", [id])
            .map_err(|_| STORAGE_ERROR)?;
    }
    Ok(())
}

fn read_record(
    connection: &Connection,
    id: i64,
) -> Result<RecordDetail, String> {
    let record = if id < 0 {
        let legacy_id = id.checked_neg().ok_or("记录不存在。")?;
        connection
            .query_row(
                "SELECT t.id, t.created_at, t.content, e.title, e.usage, e.notes, e.transcript_text
                 FROM transcripts t LEFT JOIN legacy_record_edits e ON e.id = t.id WHERE t.id = ?1",
                [legacy_id],
                |row| {
                    Ok(RecordDetail {
                        draft: None,
                        analysis_state:None,
                        transcript_times: Vec::new(),
                        summary: legacy_summary(row)?,
                        notes: row.get::<_, Option<String>>(5)?.unwrap_or_default(),
                        transcript_text: row.get(6)?,
                        transcript_events: Vec::new(),
                        legacy_content: Some(row.get(2)?),
                        segment_edits: None,
                        target_language: None,
                        timeline: Vec::new(),
                        note_sources: Vec::new(),
                        diagram: None,
                    })
                },
            )
            .optional()
    } else {
        connection
            .query_row(
                "SELECT id, title, created_at, duration_ms, provider, audio_file, error, usage, notes, transcript_text, events
                 FROM records WHERE id = ?1",
                [id],
                |row| {
                    Ok(RecordDetail {
                        draft: None,
                        analysis_state:None,
                        transcript_times: Vec::new(),
                        summary: record_summary(row)?,
                        notes: row.get(8)?,
                        transcript_text: row.get(9)?,
                        transcript_events: json_column(row, 10)?.unwrap_or_default(),
                        diagram: None,
                        legacy_content: None,
                        segment_edits: None,
                        target_language: None,
                        timeline: Vec::new(),
                        note_sources: Vec::new(),
                    })
                },
            )
            .optional()
    };
    let mut record =
        record.map_err(|_| STORAGE_ERROR)?.ok_or("记录不存在。")?;
    record.analysis_state = connection
        .query_row(
            "SELECT state FROM record_analysis WHERE record_id=?1",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| STORAGE_ERROR)?;
    record.transcript_times = connection
        .query_row(
            "SELECT data FROM record_transcript_times WHERE record_id=?1",
            [id],
            |row| json_column(row, 0),
        )
        .optional()
        .map_err(|_| STORAGE_ERROR)?
        .flatten()
        .unwrap_or_default();
    record.draft = connection
        .query_row(
            "SELECT notes,transcript FROM record_drafts WHERE record_id=?1
         AND (notes IS NOT NULL OR transcript IS NOT NULL)",
            [id],
            |row| {
                Ok(RecordDraft {
                    notes: row.get(0)?,
                    transcript_text: row.get(1)?,
                })
            },
        )
        .optional()
        .map_err(|_| STORAGE_ERROR)?;
    record.segment_edits = connection
        .query_row(
            "SELECT data FROM record_segment_edits WHERE record_id = ?1",
            [id],
            |row| json_column(row, 0),
        )
        .optional()
        .map_err(|_| STORAGE_ERROR)?
        .flatten();
    if let Some((language, timeline)) = connection
        .query_row(
            "SELECT target_language, timeline FROM record_insights WHERE record_id = ?1",
            [id],
            |row| Ok((json_column(row, 0)?, json_column(row, 1)?)),
        )
        .optional()
        .map_err(|_| STORAGE_ERROR)?
    {
        record.target_language = language;
        record.timeline = timeline.unwrap_or_default();
    }
    if !record.notes.is_empty() {
        let stored: Option<Vec<Option<u64>>> = connection
            .query_row(
                "SELECT data FROM record_note_sources WHERE record_id = ?1",
                [id],
                |row| json_column(row, 0),
            )
            .optional()
            .map_err(|_| STORAGE_ERROR)?
            .flatten();
        record.note_sources = stored.unwrap_or_else(|| {
            crate::record_ai::Input::from_record(&record)
                .map(|input| input.source_times())
                .unwrap_or_default()
        });
    }
    record.diagram = connection
        .query_row(
            "SELECT data FROM record_diagrams WHERE record_id = ?1",
            [id],
            |row| json_column(row, 0),
        )
        .optional()
        .map_err(|_| STORAGE_ERROR)?
        .flatten();
    Ok(record)
}

fn record_summary(row: &rusqlite::Row<'_>) -> rusqlite::Result<RecordSummary> {
    let error = row.get(6)?;
    Ok(RecordSummary {
        id: row.get(0)?,
        title: row.get(1)?,
        created_at: row.get(2)?,
        duration_ms: row.get::<_, i64>(3)?.max(0) as u64,
        provider: match row.get::<_, String>(4)?.as_str() {
            "openai" => Some(Provider::Openai),
            "soniox" => Some(Provider::Soniox),
            _ => None,
        },
        status: RecordStatus::from_error(&error),
        audio_available: row.get::<_, Option<String>>(5)?.is_some(),
        error,
        usage: json_column(row, 7)?,
    })
}

fn legacy_summary(row: &rusqlite::Row<'_>) -> rusqlite::Result<RecordSummary> {
    let title = row
        .get::<_, Option<String>>(3)?
        .unwrap_or_else(|| "已保存字幕".into());
    Ok(RecordSummary {
        id: -row.get::<_, i64>(0)?,
        title,
        created_at: row.get(1)?,
        duration_ms: 0,
        provider: None,
        status: RecordStatus::Complete,
        audio_available: false,
        error: None,
        usage: json_column(row, 4)?,
    })
}
