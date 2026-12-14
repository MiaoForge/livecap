use super::{STORAGE_ERROR, Storage};
use crate::{
    language::Language,
    records::{Journal, NewRecord, WavWriter},
    transcript::Provider,
};
use rusqlite::{OptionalExtension, params};
use std::{
    fs::File,
    io::{BufRead, BufReader},
    path::Path,
};
use uuid::Uuid;

#[derive(Default, serde::Serialize)]
pub struct RecoveryReport {
    pub recovered: usize,
    pub failed: usize,
    pub deletions: usize,
}

impl Storage {
    pub(super) fn remove_queued_audio(
        &self,
        directory: &Path,
        name: &str,
    ) -> Result<(), String> {
        crate::records::delete_audio(directory, name)?;
        self.connection()?
            .execute(
                "DELETE FROM pending_audio_deletions WHERE name=?1",
                [name],
            )
            .map_err(|_| STORAGE_ERROR)?;
        Ok(())
    }

    fn pending_deletions(&self) -> Result<Vec<String>, String> {
        self.connection()?
            .prepare("SELECT name FROM pending_audio_deletions")
            .and_then(|mut stmt| {
                stmt.query_map([], |row| row.get(0))?.collect()
            })
            .map_err(|_| STORAGE_ERROR.into())
    }

    pub fn begin_meeting(
        &self,
        directory: &Path,
        created: &str,
        provider: Provider,
        language: Language,
        rate: u32,
    ) -> Result<Journal, String> {
        let journal = Journal::create(directory).map_err(|_| STORAGE_ERROR)?;
        let result = self.connection()?.execute(
            "INSERT INTO pending_meetings VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                journal.id.to_string(),
                created,
                serde_json::to_string(&provider).map_err(|_| STORAGE_ERROR)?,
                serde_json::to_string(&language).map_err(|_| STORAGE_ERROR)?,
                rate
            ],
        );
        if result.is_err() {
            journal.remove();
            return Err(STORAGE_ERROR.into());
        }
        Ok(journal)
    }

    pub fn discard_empty(&self, journal: &Journal) -> Result<(), String> {
        self.connection()?
            .execute(
                "DELETE FROM pending_meetings WHERE id=?1",
                [journal.id.to_string()],
            )
            .map_err(|_| STORAGE_ERROR)?;
        journal.remove();
        Ok(())
    }

    pub fn recover_meetings(&self, directory: &Path) -> RecoveryReport {
        let mut report = RecoveryReport::default();
        if self.recover_analysis(directory).is_err() {
            report.failed += 1;
        }
        match self.pending_deletions() {
            Ok(names) => {
                for name in names {
                    if self.remove_queued_audio(directory, &name).is_err() {
                        report.deletions += 1;
                    }
                }
            }
            Err(_) => report.failed += 1,
        }
        let Ok(entries) = directory.read_dir() else {
            report.failed += 1;
            return report;
        };
        for entry in entries {
            let Ok(entry) = entry else {
                report.failed += 1;
                continue;
            };
            let path = entry.path();
            let Some(id) = path
                .file_name()
                .and_then(|n| n.to_str())
                .and_then(|n| n.strip_suffix(".pending"))
                .and_then(|n| Uuid::parse_str(n).ok())
            else {
                continue;
            };
            if !entry.file_type().is_ok_and(|kind| kind.is_file()) {
                report.failed += 1;
                continue;
            }
            let Ok(file) = File::options().read(true).write(true).open(&path)
            else {
                report.failed += 1;
                continue;
            };
            match file.try_lock() {
                Ok(()) => (),
                Err(std::fs::TryLockError::WouldBlock) => continue,
                Err(_) => {
                    report.failed += 1;
                    continue;
                }
            }
            match self.recover_one(directory, id, &file) {
                Ok(recovered) => {
                    report.recovered += usize::from(recovered);
                    if std::fs::remove_file(path).is_err() {
                        report.failed += 1;
                    }
                }
                Err(_) => report.failed += 1,
            }
        }
        report
    }

    fn recover_one(
        &self,
        directory: &Path,
        id: Uuid,
        file: &File,
    ) -> Result<bool, String> {
        let row = self
            .connection()?
            .query_row(
                "SELECT created_at, provider, language, rate
             FROM pending_meetings WHERE id=?1",
                [id.to_string()],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, u32>(3)?,
                    ))
                },
            )
            .optional()
            .map_err(|_| STORAGE_ERROR)?;
        // The archive transaction may have committed before file cleanup.
        let Some((created_at, provider, language, rate)) = row else {
            return Ok(false);
        };
        let mut events = Vec::new();
        let mut damaged = false;
        for line in BufReader::new(file).split(b'\n') {
            let line = line.map_err(|_| STORAGE_ERROR)?;
            // Ignore a torn final write without losing earlier confirmed text.
            if let Ok(frame) = serde_json::from_slice(&line) {
                events.push(frame);
            } else {
                damaged = true;
            }
        }
        let audio = WavWriter::recover(directory, id, rate)?;
        if events.is_empty() && audio.is_none() {
            if damaged {
                return Err(STORAGE_ERROR.into());
            }
            self.connection()?
                .execute(
                    "DELETE FROM pending_meetings WHERE id=?1",
                    [id.to_string()],
                )
                .map_err(|_| STORAGE_ERROR)?;
            return Ok(false);
        } else {
            self.archive_record(
                NewRecord {
                    provider: serde_json::from_str(&provider)
                        .map_err(|_| STORAGE_ERROR)?,
                    target_language: serde_json::from_str(&language)
                        .map_err(|_| STORAGE_ERROR)?,
                    created_at,
                    audio,
                    events,
                    usage: None,
                    error: Some(
                        "上次会议意外中断，已恢复可用录音和转写。".into(),
                    ),
                },
                Some(id),
            )?;
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::records::{RecordStatus, Recorder};
    use crate::transcript::StreamEvent;
    use std::{fs, io::Write};

    #[test]
    fn restart_restores_confirmed_text_and_repairs_pcm_once() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let path = root.join("archive.sqlite3");
        let storage = Storage::open(&path).unwrap();
        let journal = storage
            .begin_meeting(
                &root,
                "2026-01-01",
                Provider::Soniox,
                Language::Ja,
                16000,
            )
            .unwrap();
        let id = journal.id;
        let recorder = Recorder::new(journal, || {});
        let mut writer = WavWriter::start(&root, 16000, id).unwrap();
        writer.append(&[42; 3201]).unwrap();
        recorder.observe(&StreamEvent::Transcript(
            serde_json::from_value(serde_json::json!({
                "session_id":"one","finished":false,"tokens":[
                    {"text":"hello","is_final":true,
                    "translation_status":"original"},
                    {"text":"draft","is_final":false,
                    "translation_status":"original"}]
            }))
            .unwrap(),
        ));
        storage.recover_meetings(&root);
        assert!(storage.list_records().unwrap().is_empty());
        drop((writer, recorder, storage));
        let pending = root.join(format!("{id}.pending"));
        File::options()
            .append(true)
            .open(&pending)
            .unwrap()
            .write_all(b"{")
            .unwrap();
        let storage = Storage::open(&path).unwrap();
        assert_eq!(storage.recover_meetings(&root).recovered, 1);
        assert!(!pending.exists());
        // Simulate a crash after commit but before journal removal.
        fs::write(&pending, b"stale").unwrap();
        storage.recover_meetings(&root);
        let rows = storage.list_records().unwrap();
        assert_eq!(rows.len(), 1);
        assert!(matches!(rows[0].status, RecordStatus::Partial));
        assert_eq!(rows[0].duration_ms, 100);
        let record = storage.get_record(rows[0].id).unwrap();
        assert!(record.target_language == Some(Language::Ja));
        assert_eq!(record.transcript_events[0].tokens.len(), 1);
        assert_eq!(record.transcript_events[0].tokens[0].text, "hello");
        let wav = fs::read(root.join(format!("{id}.wav"))).unwrap();
        assert_eq!(&wav[40..44], &3200u32.to_le_bytes());
        assert_eq!(&wav[44..], &[42; 3200]);
        drop(storage);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn unreadable_content_is_retained_for_retry() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let storage = Storage::initialize(
            rusqlite::Connection::open_in_memory().unwrap(),
        )
        .unwrap();
        let journal = storage
            .begin_meeting(&root, "now", Provider::Soniox, Language::Zh, 16000)
            .unwrap();
        let path = root.join(format!("{}.pending", journal.id));
        drop(journal);
        fs::write(&path, b"{").unwrap();
        assert_eq!(storage.recover_meetings(&root).failed, 1);
        assert_eq!(fs::read(&path).unwrap(), b"{");
        fs::write(&path, b"").unwrap();
        assert_eq!(storage.recover_meetings(&root).failed, 0);
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn interrupted_start_does_not_create_a_phantom_record() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let storage = Storage::initialize(
            rusqlite::Connection::open_in_memory().unwrap(),
        )
        .unwrap();
        let journal = storage
            .begin_meeting(
                &root,
                "2026-01-01",
                Provider::Openai,
                Language::Zh,
                24000,
            )
            .unwrap();
        drop(WavWriter::start(&root, 24000, journal.id).unwrap());
        drop(journal);
        storage.recover_meetings(&root);
        assert!(storage.list_records().unwrap().is_empty());
        fs::remove_dir(root).unwrap();
    }
}
