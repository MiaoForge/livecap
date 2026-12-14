use super::{knowledge::upsert_knowledge_library as write_knowledge, *};
use crate::{
    knowledge::{Generation, sample_cache},
    language::Language,
    records::{
        NewRecord, RecordInsights, RecordPatch, RecordStatus, SessionMode,
    },
    transcript::Provider,
    usage::{Snapshot, Tokens},
};
use rusqlite::params;

fn decode_settings(data: &str) -> serde_json::Result<Settings> {
    serde_json::from_str(data)
}

#[test]
fn microphone_is_meeting_only_and_opt_out_survives_reload() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let mut settings = Settings::default();
    assert!(settings.captures_microphone(SessionMode::Meeting));
    assert!(!settings.captures_microphone(SessionMode::Subtitle));
    settings.meeting_microphone = false;
    storage.save_settings(settings).unwrap();
    let settings = storage.load_settings().unwrap();
    assert!(!settings.captures_microphone(SessionMode::Meeting));
    assert!(!settings.captures_microphone(SessionMode::Subtitle));
}

#[test]
fn migrates_old_source_selection_without_changing_target_or_preferences() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let settings = decode_settings(
        r#"{"sourceLanguage":"fr","targetLanguage":"fr","fontSize":30,"alwaysOnTop":false}"#,
    )
    .unwrap();
    storage.save_settings(settings).unwrap();
    let saved = serde_json::to_value(storage.load_settings().unwrap()).unwrap();
    assert!(saved.get("sourceLanguage").is_none());
    assert_eq!(saved["targetLanguage"], "fr");
    assert_eq!(saved["fontSize"], 30);
    assert_eq!(saved["alwaysOnTop"], false);
    assert!(decode_settings(r#"{"targetLanguage":"unknown"}"#).is_err());
}

#[test]
fn old_settings_receive_caption_defaults_and_validate_new_fields() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let old =
        decode_settings(r#"{"fontSize":30,"alwaysOnTop":false}"#).unwrap();
    let initial = serde_json::to_value(old).unwrap();
    assert!(initial.get("sourceLanguage").is_none());
    assert_eq!(initial["targetLanguage"], "zh");
    assert_eq!(initial["meetingMicrophone"], true);
    assert_eq!(initial["liveMeetingSummary"], true);
    assert_eq!(initial["captionMode"], "both");
    assert_eq!(initial["translationFirst"], true);
    assert_eq!(initial["captionTheme"], "dark");
    assert_eq!(initial["captionOpacity"], 0.9);
    assert_eq!(initial["onboardingComplete"], false);
    assert_eq!(initial["fontSize"], 30);
    for key in ["translationModel", "knowledgeModel", "analysisModel"] {
        assert_eq!(initial[key], "gpt-6-luna");
    }
    assert!(decode_settings(r#"{"analysisModel":"invalid"}"#).is_err());
    let valid: Settings = serde_json::from_value(serde_json::json!({
        "targetLanguage":"ja", "captionMode":"translation",
        "captionTheme":"light", "captionOpacity":0.65, "onboardingComplete":true,
        "analysisModel":"gpt-6.2-sol", "knowledgeModel":"gpt-6.1-terra",
        "liveMeetingSummary":false
    }))
    .unwrap();
    storage.save_settings(valid).unwrap();
    let saved = serde_json::to_value(storage.load_settings().unwrap()).unwrap();
    assert_eq!(saved["captionMode"], "translation");
    assert_eq!(saved["captionTheme"], "light");
    assert_eq!(saved["onboardingComplete"], true);
    assert_eq!(saved["liveMeetingSummary"], false);
    assert_eq!(saved["analysisModel"], "gpt-6.2-sol");
    assert_eq!(saved["knowledgeModel"], "gpt-6.1-terra");
    assert_eq!(saved["translationModel"], "gpt-6-luna");
    storage
        .save_settings(Settings {
            target_language: Language::En,
            ..Settings::default()
        })
        .unwrap();
    assert!(
        storage
            .save_settings(Settings {
                caption_opacity: 0.5,
                ..Settings::default()
            })
            .is_err()
    );
}

#[test]
fn segment_edits_persist_with_corrected_text_and_preserve_raw_record() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let id = -storage.save_transcript("original transcript").unwrap();
    let segment_edits =
        serde_json::json!({"s1":{"text":"edited","speaker":"Lin"}});
    let missing: RecordPatch = serde_json::from_value(serde_json::json!({
        "segmentEdits":segment_edits
    }))
    .unwrap();
    assert!(storage.update_record(id, missing).is_err());
    let patch: RecordPatch = serde_json::from_value(serde_json::json!({
        "segmentEdits":segment_edits,"transcriptText":"edited source"
    }))
    .unwrap();
    storage.update_record(id, patch).unwrap();
    let record = serde_json::to_value(storage.get_record(id).unwrap()).unwrap();
    assert_eq!(record["segmentEdits"], segment_edits);
    assert_eq!(record["transcriptText"], "edited source");
    assert_eq!(record["legacyContent"], "original transcript");
    storage.delete_transcript(-id).unwrap();
    let id = -storage.save_transcript("new").unwrap();
    assert!(storage.get_record(id).unwrap().segment_edits.is_none());
}

#[test]
fn deleting_records_removes_audio_and_related_data_but_preserves_usage() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let directory = std::env::temp_dir()
        .join(format!("livecap-delete-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&directory).unwrap();
    let audio_name = format!("{}.wav", uuid::Uuid::new_v4());
    std::fs::write(directory.join(&audio_name), b"audio").unwrap();
    let id = storage
        .save_record(NewRecord {
            target_language: Language::Zh,
            provider: Provider::Openai,
            created_at: storage.record_timestamp().unwrap(),
            audio: Some(crate::records::AudioArtifact {
                file_name: audio_name.clone(),
                duration_ms: 500,
            }),
            error: None,
            usage: None,
            events: Vec::new(),
        })
        .unwrap();
    let legacy = -storage.save_transcript("legacy source").unwrap();
    let retained = -storage.save_transcript("keep this").unwrap();
    for record_id in [id, legacy] {
        storage
            .save_record_analysis(
                record_id,
                None,
                Some(Tokens::priced(100, 0, 20, Default::default())),
            )
            .unwrap();
        let connection = storage.connection().unwrap();
        for (table, data) in [
            ("record_note_sources", "[]"),
            ("record_diagrams", r#"{"nodes":[],"edges":[]}"#),
            ("record_segment_edits", "{}"),
        ] {
            connection
                .execute(
                    &format!(
                        "INSERT INTO {table} (record_id,data) VALUES (?1,?2)"
                    ),
                    params![record_id, data],
                )
                .unwrap();
        }
    }
    // Invalid filenames must not delete files outside the recording directory or the record.
    storage
        .connection()
        .unwrap()
        .execute(
            "UPDATE records SET audio_file='../outside.wav' WHERE id=?1",
            [id],
        )
        .unwrap();
    assert!(storage.delete_record(id, &directory).is_err());
    assert_eq!(storage.list_records().unwrap().len(), 3);
    assert_eq!(storage.list_usage().unwrap().len(), 2);
    storage
        .connection()
        .unwrap()
        .execute(
            "UPDATE records SET audio_file=?1 WHERE id=?2",
            params![audio_name, id],
        )
        .unwrap();
    storage.connection().unwrap().execute_batch(
        "CREATE TRIGGER block_cleanup BEFORE INSERT ON pending_audio_deletions
         BEGIN SELECT RAISE(ABORT, 'cannot queue'); END;"
    ).unwrap();
    assert!(storage.delete_record(id, &directory).is_err());
    assert!(storage.get_record(id).is_ok());
    assert!(directory.join(&audio_name).exists());
    storage
        .connection()
        .unwrap()
        .execute_batch("DROP TRIGGER block_cleanup;")
        .unwrap();
    // A temporary filesystem error leaves durable work after commit.
    let path = directory.join(&audio_name);
    std::fs::remove_file(&path).unwrap();
    std::fs::create_dir(&path).unwrap();
    assert!(storage.delete_record(id, &directory).unwrap());
    assert_eq!(storage.recover_meetings(&directory).deletions, 1);
    std::fs::remove_dir(&path).unwrap();
    std::fs::write(&path, b"audio").unwrap();
    assert_eq!(storage.recover_meetings(&directory).deletions, 0);
    assert!(!directory.join(&audio_name).exists());
    storage.delete_record(legacy, &directory).unwrap();
    assert!(storage.delete_record(id, &directory).is_err());
    assert!(storage.delete_record(i64::MIN, &directory).is_err());
    assert!(storage.get_record(id).is_err());
    assert!(storage.get_record(legacy).is_err());
    assert_eq!(storage.list_records().unwrap()[0].id, retained);
    let usage = storage.list_usage().unwrap();
    assert_eq!(usage.len(), 2);
    assert!(usage.iter().all(|entry| entry.record_id.is_none()
        && matches!(entry.mode, SessionMode::Meeting)));
    let connection = storage.connection().unwrap();
    for table in [
        "record_insights",
        "record_note_sources",
        "record_diagrams",
        "record_segment_edits",
        "legacy_record_edits",
    ] {
        let count: i64 = connection
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(count, 0, "{table}");
    }
    std::fs::remove_dir(directory).unwrap();
}

#[test]
fn records_round_trip_with_legacy_compatibility_and_analysis_usage() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let legacy = -storage.save_transcript("old source").unwrap();
    let id = storage
        .save_record(NewRecord {
            target_language: Language::Zh,
            provider: Provider::Openai,
            created_at: storage.record_timestamp().unwrap(),
            audio: Some(crate::records::AudioArtifact {
                file_name: "stored.wav".into(),
                duration_ms: 500,
            }),
            error: Some("network".into()),
            usage: None,
            events: Vec::new(),
        })
        .unwrap();
    assert_eq!(storage.list_records().unwrap().len(), 2);
    assert_eq!(storage.record_audio_file(id).unwrap(), "stored.wav");
    assert!(storage.record_audio_file(legacy).is_err());
    let old = storage.get_record(id).unwrap();
    assert!(matches!(old.summary.status, RecordStatus::Partial));
    assert_eq!(old.summary.duration_ms, 500);
    storage
        .update_record(
            id,
            RecordPatch {
                notes: Some("manual".into()),
                transcript_text: Some("corrected".into()),
                ..RecordPatch::default()
            },
        )
        .unwrap();
    let tokens = Tokens::priced(100, 10, 40, Default::default());
    assert!(
        storage
            .save_record_analysis(
                id,
                Some((
                    &old,
                    &RecordInsights {
                        source_times: Vec::new(),
                        diagram: None,
                        title: "AI title".into(),
                        notes: Some("AI".into()),
                        timeline: Vec::new()
                    },
                    Language::Zh
                )),
                Some(tokens)
            )
            .is_err()
    );
    let stored = storage.get_record(id).unwrap();
    assert_eq!(stored.notes, "manual");
    assert_eq!(stored.transcript_text.as_deref(), Some("corrected"));
    let usage = serde_json::to_value(stored.summary.usage.unwrap()).unwrap();
    assert_eq!(usage["input_tokens"], 100);
    assert_eq!(usage["analysis_usd"].as_f64().unwrap(), tokens.estimate());
    let edited = storage
        .update_record(
            legacy,
            RecordPatch {
                title: Some("旧记录".into()),
                ..RecordPatch::default()
            },
        )
        .unwrap();
    assert_eq!(edited.summary.title, "旧记录");
    assert_eq!(edited.legacy_content.as_deref(), Some("old source"));
    let legacy_usage = storage
        .save_record_analysis(legacy, None, Some(tokens))
        .unwrap();
    assert!(legacy_usage.summary.usage.is_some());
    storage.delete_transcript(-legacy).unwrap();
    let replacement = -storage.save_transcript("fresh source").unwrap();
    let fresh = storage.get_record(replacement).unwrap();
    assert_eq!(fresh.summary.title, "已保存字幕");
    assert!(fresh.summary.usage.is_none());
}

#[test]
fn live_summary_archives_its_own_citation_times_without_charging_again() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let id = storage
        .save_record(NewRecord {
            target_language: Language::Zh,
            provider: Provider::Openai,
            created_at: storage.record_timestamp().unwrap(),
            audio: None,
            error: None,
            usage: Some(Snapshot::for_record_analysis(
                1,
                Some(Provider::Openai),
            )),
            events: Vec::new(),
        })
        .unwrap();
    let before =
        serde_json::to_value(storage.get_record(id).unwrap().summary.usage)
            .unwrap();
    let insights = RecordInsights {
        source_times: vec![Some(12_000)],
        title: "In-progress summary".into(),
        notes: Some("Point [S1]".into()),
        timeline: vec![crate::records::TimelinePoint {
            start_ms: Some(12_000),
            title: "Point".into(),
            summary: "Supported point".into(),
            details: Vec::new(),
        }],
        diagram: Some(crate::records::RecordDiagram {
            nodes: vec![crate::records::DiagramNode {
                source_id: Some(1),
                id: "point".into(),
                label: "Point".into(),
                start_ms: Some(12_000),
            }],
            edges: Vec::new(),
        }),
    };
    storage
        .save_live_record_summary(id, &insights, Language::Zh)
        .unwrap();
    let saved = storage.get_record(id).unwrap();
    assert_eq!(saved.notes, "Point [S1]");
    assert_eq!(saved.note_sources, [Some(12_000)]);
    assert_eq!(saved.timeline[0].start_ms, Some(12_000));
    assert_eq!(saved.diagram.unwrap().nodes[0].source_id, Some(1));
    assert_eq!(serde_json::to_value(saved.summary.usage).unwrap(), before);
    // A failed final analysis records only its usage and leaves the live summary intact.
    let after_failure = storage
        .save_record_analysis(
            id,
            None,
            Some(Tokens::priced(10, 0, 5, Default::default())),
        )
        .unwrap();
    assert_eq!(after_failure.notes, "Point [S1]");
    assert_eq!(after_failure.note_sources, [Some(12_000)]);
    storage
        .update_record(
            id,
            RecordPatch {
                notes: Some("Manual correction".into()),
                ..RecordPatch::default()
            },
        )
        .unwrap();
    storage
        .save_live_record_summary(id, &insights, Language::Zh)
        .unwrap();
    assert_eq!(storage.get_record(id).unwrap().notes, "Manual correction");
}

#[test]
fn generated_summary_persists_timeline_without_overwriting_a_new_title() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let id = storage
        .save_record(NewRecord {
            provider: Provider::Openai,
            target_language: Language::Ja,
            created_at: storage.record_timestamp().unwrap(),
            audio: None,
            error: None,
            usage: None,
            events: Vec::new(),
        })
        .unwrap();
    let original = storage.get_record(id).unwrap();
    storage
        .update_record(
            id,
            RecordPatch {
                title: Some("手動タイトル".into()),
                ..RecordPatch::default()
            },
        )
        .unwrap();
    let result = storage
        .save_record_analysis(
            id,
            Some((
                &original,
                &RecordInsights {
                    source_times: vec![Some(42)],
                    diagram: None,
                    title: "自動タイトル".into(),
                    notes: Some("要点".into()),
                    timeline: vec![crate::records::TimelinePoint {
                        start_ms: Some(42),
                        title: "開始".into(),
                        summary: "概要".into(),
                        details: vec![],
                    }],
                },
                Language::Ja,
            )),
            None,
        )
        .unwrap();
    assert_eq!(result.summary.title, "手動タイトル");
    assert_eq!(result.notes, "要点");
    assert_eq!(result.timeline[0].start_ms, Some(42));
    assert_eq!(result.note_sources, [Some(42)]);
    assert!(result.target_language == Some(Language::Ja));
    assert!(storage.load_settings().unwrap().auto_generate_meeting_notes);
}

#[test]
fn existing_note_citations_resolve_from_confirmed_originals_and_survive_transcript_edits()
 {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let events = serde_json::from_value(serde_json::json!([
            {"session_id":"test","finished":false,"tokens":[{"text":"draft","is_final":false,"start_ms":10,"translation_status":"original"}]},
            {"session_id":"test","finished":false,"tokens":[{"text":"translated","is_final":true,
                "start_ms":20,"translation_status":"translation"}]},
            {"session_id":"test","finished":false,"tokens":[{"text":"first","is_final":true,"start_ms":6000,"translation_status":"original"}]},
            {"session_id":"test","finished":false,"tokens":[{"text":"second","is_final":true,"start_ms":21000,"translation_status":"original"}]}
        ])).unwrap();
    let id = storage
        .save_record(NewRecord {
            provider: Provider::Openai,
            target_language: Language::Zh,
            created_at: storage.record_timestamp().unwrap(),
            audio: None,
            error: None,
            usage: None,
            events,
        })
        .unwrap();
    let notes = "引用原文 [S2]。";
    let existing = storage
        .update_record(
            id,
            RecordPatch {
                notes: Some(notes.into()),
                ..RecordPatch::default()
            },
        )
        .unwrap();
    assert_eq!(existing.note_sources, vec![Some(6000), Some(21000)]);
    let patch = serde_json::from_value(serde_json::json!({
        "transcriptText":"[00:06] A：edited\n[00:21] B：second",
        "segmentEdits":{"s1":{"text":"edited"}},
        "transcriptTimes":[6000,21000]
    }))
    .unwrap();
    storage.update_record(id, patch).unwrap();
    let edited = storage.get_record(id).unwrap();
    assert_eq!(
        crate::record_ai::Input::from_record(&edited)
            .unwrap()
            .source_times(),
        [Some(6000), Some(21000)]
    );
    let corrected = storage
        .update_record(
            id,
            RecordPatch {
                transcript_text: Some("Corrected text".into()),
                ..RecordPatch::default()
            },
        )
        .unwrap();
    assert!(corrected.transcript_times.is_empty());
    assert_eq!(corrected.note_sources, existing.note_sources);
    assert_eq!(corrected.notes, notes);
}

#[test]
fn subtitle_usage_creates_no_archive_record() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let date = storage.record_timestamp().unwrap();
    storage
        .save_subtitle_usage(
            &date,
            Snapshot::for_record_analysis(3, Some(Provider::Openai)),
        )
        .unwrap();
    assert!(storage.list_records().unwrap().is_empty());
    let usage = storage.list_usage().unwrap();
    assert_eq!(usage.len(), 1);
    assert!(matches!(usage[0].mode, SessionMode::Subtitle));
    assert!(usage[0].record_id.is_none());
    assert_eq!(usage[0].created_at, date);
}

#[test]
fn existing_knowledge_is_filtered_on_read_without_changing_stored_data_or_usage()
 {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let mut cache = sample_cache(&["__attribute__", "--help", "AST"]);
    cache.entries[2].aliases = vec!["--ast-dump".into(), "syntax tree".into()];
    cache.usage.input_tokens = 123;
    cache.updated_at = "2026-11-08T00:00:00.000Z".into();
    write_knowledge(&storage.connection().unwrap(), &cache).unwrap();
    let loaded = storage.load_knowledge().unwrap().unwrap();
    assert_eq!(loaded.entries.len(), 1);
    assert_eq!(loaded.entries[0].term, "AST");
    assert_eq!(loaded.entries[0].aliases, ["syntax tree"]);
    assert_eq!(loaded.usage.input_tokens, 123);
    assert_eq!(loaded.updated_at, cache.updated_at);
    let stored: String = storage
        .connection()
        .unwrap()
        .query_row("SELECT data FROM knowledge_libraries LIMIT 1", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert!(stored.contains("__attribute__"));
    assert!(stored.contains("--ast-dump"));
    let only_code = sample_cache(&["__builtin_expect"]);
    write_knowledge(&storage.connection().unwrap(), &only_code).unwrap();
    let loaded = storage.load_knowledge().unwrap().unwrap();
    assert!(loaded.entries.is_empty());
    assert!(!loaded.enabled);
}

#[test]
fn code_only_replacement_preserves_previous_knowledge_and_meeting_usage_is_recorded()
 {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    storage.replace_knowledge(sample_cache(&["AST"])).unwrap();
    assert!(
        storage
            .replace_knowledge(sample_cache(&["__attribute__"]))
            .is_err()
    );
    assert_eq!(
        storage
            .append_meeting_knowledge(sample_cache(&["-O2"]))
            .unwrap(),
        0
    );
    let saved = storage.load_knowledge().unwrap().unwrap();
    assert_eq!(saved.entries.len(), 1);
    assert_eq!(saved.entries[0].term, "AST");
    assert_eq!(storage.list_knowledge_usage().unwrap().len(), 2);
}

#[test]
fn preparing_new_knowledge_keeps_the_active_sessions_vocabulary_snapshot() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    storage.replace_knowledge(sample_cache(&["AST"])).unwrap();
    let active_snapshot = storage.load_knowledge().unwrap().unwrap();
    storage.replace_knowledge(sample_cache(&["Sema"])).unwrap();
    let next_snapshot = storage.load_knowledge().unwrap().unwrap();
    let context = std::collections::VecDeque::new();
    assert_eq!(
        crate::knowledge::merge_asr_terms(&[], Some(&active_snapshot), ""),
        ["AST"]
    );
    assert_eq!(
        crate::knowledge::merge_asr_terms(&[], Some(&next_snapshot), ""),
        ["Sema"]
    );
    assert_eq!(active_snapshot.retrieve("AST", &context, &[]).len(), 1);
    assert!(active_snapshot.retrieve("Sema", &context, &[]).is_empty());
    assert_eq!(next_snapshot.retrieve("Sema", &context, &[]).len(), 1);
}

#[test]
fn invalid_or_cancelled_replacement_preserves_current_cache() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    assert!(storage.load_knowledge().unwrap().is_none());
    let old = storage.replace_knowledge(sample_cache(&["AST"])).unwrap();
    assert!(old.updated_at.ends_with('Z'));
    let mut invalid = sample_cache(&["Sema"]);
    invalid.entries[0].source_urls =
        vec!["https://unverified.example.com/".into()];
    assert!(storage.replace_knowledge(invalid).is_err());
    let generation = Generation::default();
    let ticket = generation.begin().unwrap();
    assert!(generation.edit(|| storage.clear_knowledge()).is_err());
    generation.cancel();
    assert!(
        ticket
            .commit(|| storage.replace_knowledge(sample_cache(&["LLVM"])))
            .is_err()
    );
    drop(ticket);
    let saved = storage.load_knowledge().unwrap().unwrap();
    assert_eq!(saved.entries[0].term, "AST");
    assert_eq!(saved.updated_at, old.updated_at);
    assert_eq!(storage.list_knowledge_usage().unwrap().len(), 1);
}

#[test]
fn knowledge_usage_backfills_once_and_survives_cache_replacement_and_clear() {
    let connection = Connection::open_in_memory().unwrap();
    connection
        .execute_batch(
            "CREATE TABLE knowledge_cache (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL);",
        )
        .unwrap();
    let mut old = sample_cache(&["AST"]);
    old.updated_at = "2026-11-06T00:00:00.000Z".into();
    connection
        .execute(
            "INSERT INTO knowledge_cache (id, data) VALUES (1, ?1)",
            [serde_json::to_string(&old).unwrap()],
        )
        .unwrap();
    let storage = Storage::initialize(connection).unwrap();
    let storage = Storage::initialize(storage.0.into_inner().unwrap()).unwrap();
    assert_eq!(storage.list_knowledge_usage().unwrap().len(), 1);

    storage.replace_knowledge(sample_cache(&["Sema"])).unwrap();
    storage.clear_knowledge().unwrap();
    let history = storage.list_knowledge_usage().unwrap();
    assert_eq!(history.len(), 2);
    assert!(
        history
            .iter()
            .any(|entry| entry.created_at == old.updated_at)
    );
}

#[test]
fn meeting_terms_append_once_and_survive_refresh_of_the_same_domain() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    storage.replace_knowledge(sample_cache(&["AST"])).unwrap();
    for expected in [1, 0] {
        let mut learned = sample_cache(&["PGO"]);
        learned.entries[0].coverage_area =
            crate::knowledge_generate::MEETING_AREA.into();
        assert_eq!(
            storage.append_meeting_knowledge(learned).unwrap(),
            expected
        );
    }
    let cache = storage.replace_knowledge(sample_cache(&["Sema"])).unwrap();
    assert_eq!(
        cache
            .entries
            .iter()
            .map(|entry| entry.term.as_str())
            .collect::<Vec<_>>(),
        ["Sema", "PGO"]
    );
    assert_eq!(storage.list_knowledge_usage().unwrap().len(), 4);
}

#[test]
fn disabling_and_removing_cache_entries_keeps_manual_terms() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    storage
        .save_settings(Settings {
            terms: vec!["AST".into()],
            ..Settings::default()
        })
        .unwrap();
    storage.replace_knowledge(sample_cache(&["AST"])).unwrap();
    storage
        .edit_knowledge(|cache| {
            cache.entries.clear();
            cache.enabled = false;
        })
        .unwrap();
    let cached = storage.load_knowledge().unwrap().unwrap();
    assert!(!cached.enabled && cached.entries.is_empty());
    assert_eq!(storage.load_settings().unwrap().terms, ["AST"]);
    storage.clear_knowledge().unwrap();
    assert!(storage.load_knowledge().unwrap().is_none());
}

#[test]
fn domains_persist_independently_and_enabled_libraries_are_combined() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    storage
        .replace_knowledge(sample_cache(&["AST", "LLVM"]))
        .unwrap();
    let mut design = sample_cache(&["Figma", "LLVM"]);
    design.domain = "Design".into();
    design.focus = "Interfaces".into();
    storage.replace_knowledge(design).unwrap();
    let libraries = storage.list_knowledge_libraries().unwrap();
    assert_eq!(libraries.len(), 2);
    let compiler = libraries
        .iter()
        .find(|library| library.cache.domain == "Compiler engineering")
        .unwrap();
    let compiler_id = compiler.id.clone();
    assert_eq!(compiler.cache.entries[0].term, "AST");
    let combined = storage.active_knowledge("").unwrap().unwrap();
    assert_eq!(combined.entries.len(), 3);
    assert!(combined.entries.iter().any(|entry| entry.term == "AST"));
    assert!(combined.entries.iter().any(|entry| entry.term == "Figma"));
    storage.edit_knowledge_library(&compiler_id, false).unwrap();
    let combined = storage.active_knowledge("").unwrap().unwrap();
    assert!(!combined.entries.iter().any(|entry| entry.term == "AST"));
    storage.replace_knowledge(sample_cache(&["Clang"])).unwrap();
    let libraries = storage.list_knowledge_libraries().unwrap();
    assert_eq!(libraries.len(), 2);
    assert_eq!(
        libraries
            .iter()
            .find(|library| library.cache.domain == "Compiler engineering")
            .unwrap()
            .id,
        compiler_id
    );
    assert!(libraries.iter().any(|library| {
        library
            .cache
            .entries
            .iter()
            .any(|entry| entry.term == "Figma")
    }));
    assert!(storage.edit_knowledge_library("missing", false).is_err());
    storage.clear_knowledge().unwrap();
    assert!(storage.list_knowledge_libraries().unwrap().is_empty());
    assert!(storage.active_knowledge("").unwrap().is_none());
}

#[test]
fn legacy_knowledge_migrates_once_and_remains_saved_on_reopen() {
    let connection = Connection::open_in_memory().unwrap();
    connection
        .execute_batch("CREATE TABLE knowledge_cache (id INTEGER PRIMARY KEY, data TEXT NOT NULL);")
        .unwrap();
    connection
        .execute(
            "INSERT INTO knowledge_cache VALUES (1, ?1)",
            [serde_json::to_string(&sample_cache(&["AST"])).unwrap()],
        )
        .unwrap();
    let storage = Storage::initialize(connection).unwrap();
    let first = storage.list_knowledge_libraries().unwrap();
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].cache.entries[0].term, "AST");
    let connection = storage.0.into_inner().unwrap();
    let reopened = Storage::initialize(connection).unwrap();
    let second = reopened.list_knowledge_libraries().unwrap();
    assert_eq!(second.len(), 1);
    assert_eq!(first[0].id, second[0].id);
}

#[test]
fn old_settings_default_to_openai_and_keep_preferences() {
    let saved = decode_settings(
            r#"{"terms":["Clang"],"model":"stt-rt-v6","translationProvider":"soniox","fontSize":24,"alwaysOnTop":true}"#,
        )
        .unwrap();
    assert_eq!(saved.provider, Provider::Openai);
    assert_eq!(saved.terms, ["Clang"]);
}

#[test]
fn settings_and_explicit_transcript_storage() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    assert_eq!(storage.load_settings().unwrap().font_size, 24);
    assert!(storage.list_transcripts().unwrap().is_empty());

    let settings = Settings {
        terms: vec![" LLVM ".into(), "LLVM".into(), "".into(), "C++".into()],
        ..Settings::default()
    };
    storage.save_settings(settings).unwrap();
    assert_eq!(storage.load_settings().unwrap().terms, ["LLVM", "C++"]);
    assert!(storage.save_transcript(" ").is_err());
    let id = storage.save_transcript("LLVM\n你好").unwrap();
    let saved = storage.list_transcripts().unwrap();
    assert_eq!(saved[0].id, id);
    assert_eq!(saved[0].content, "LLVM\n你好");
    assert!(saved[0].created_at.ends_with('Z'));
    storage.delete_transcript(id).unwrap();
    assert!(storage.list_transcripts().unwrap().is_empty());
}

#[test]
fn settings_validation_rejects_out_of_range_values() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let bad_opacity = Settings {
        caption_opacity: 0.4,
        ..Settings::default()
    };
    assert!(storage.save_settings(bad_opacity).is_err());

    let bad_font = Settings {
        font_size: 40,
        ..Settings::default()
    };
    assert!(storage.save_settings(bad_font).is_err());

    let bad_model = Settings {
        model: "   ".into(),
        ..Settings::default()
    };
    assert!(storage.save_settings(bad_model).is_err());

    let bad_openai_term = Settings {
        provider: Provider::Openai,
        terms: vec!["<script>".into()],
        ..Settings::default()
    };
    assert!(storage.save_settings(bad_openai_term).is_err());
}

#[test]
fn toggling_one_knowledge_library_does_not_overwrite_latest_library() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let mut first = sample_cache(&["LLVM"]);
    first.domain = "编译器".into();
    first.focus = "LLVM".into();
    storage.replace_knowledge(first).unwrap();

    let mut second = sample_cache(&["CUDA"]);
    second.domain = "GPU".into();
    second.focus = "CUDA".into();
    storage.replace_knowledge(second).unwrap();

    let libs = storage.list_knowledge_libraries().unwrap();
    let llvm_lib = libs
        .iter()
        .find(|lib| lib.cache.domain == "编译器")
        .unwrap();
    storage.edit_knowledge_library(&llvm_lib.id, false).unwrap();

    let updated = storage.list_knowledge_libraries().unwrap();
    let gpu = updated
        .iter()
        .find(|lib| lib.cache.domain == "GPU")
        .unwrap();
    let llvm = updated
        .iter()
        .find(|lib| lib.cache.domain == "编译器")
        .unwrap();
    assert!(gpu.cache.enabled);
    assert!(!llvm.cache.enabled);
}

#[test]
fn archive_includes_older_titles_without_loading_record_bodies() {
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    storage
        .connection()
        .unwrap()
        .execute_batch(
            "WITH RECURSIVE seq(i) AS (
            VALUES(1) UNION ALL SELECT i + 1 FROM seq WHERE i < 205
         )
         INSERT INTO records
            (title, created_at, duration_ms, provider, events, usage)
         SELECT 'Talk ' || i, '2026-05-01', 500, 'openai', '[]', 'invalid'
         FROM seq;
         INSERT INTO transcripts (created_at, content)
         VALUES ('2025-01-01', 'legacy');
         UPDATE records SET audio_file = 'sample.wav', error = 'partial'
         WHERE id = 1;",
        )
        .unwrap();
    let rows = storage.list_records().unwrap();
    assert_eq!(rows.len(), 206);
    assert_eq!(rows[0].id, 205);
    assert_eq!(rows[204].title, "Talk 1");
    assert!(rows[204].audio_available);
    assert!(matches!(rows[204].status, RecordStatus::Partial));
    assert_eq!(rows[205].id, -1);
    assert_eq!(rows[205].title, "已保存字幕");
}

#[test]
fn drafts_are_local_and_cleared_only_for_saved_fields() {
    use crate::records::RecordDraft;
    let storage =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    let id = -storage.save_transcript("original").unwrap();
    let draft = || RecordDraft {
        notes: Some("draft".into()),
        transcript_text: Some("unsaved".into()),
    };
    storage.save_draft(id, draft()).unwrap();
    let record = storage.get_record(id).unwrap();
    assert!(record.notes.is_empty() && record.transcript_text.is_none());
    assert_eq!(record.draft.unwrap().notes.as_deref(), Some("draft"));
    let saved = storage
        .update_record(
            id,
            RecordPatch {
                notes: Some("saved".into()),
                ..Default::default()
            },
        )
        .unwrap();
    let item = storage.list_records().unwrap().remove(0);
    assert_eq!(item.analysis_state.as_deref(), Some("saved"));
    let remaining = saved.draft.unwrap();
    assert!(remaining.notes.is_none());
    assert_eq!(remaining.transcript_text.as_deref(), Some("unsaved"));
    storage.delete_record(id, &std::env::temp_dir()).unwrap();
    assert!(storage.save_draft(id, draft()).is_err());
}

#[test]
fn revising_a_term_preserves_sources_and_rejects_invalid_aliases() {
    let db =
        Storage::initialize(Connection::open_in_memory().unwrap()).unwrap();
    db.replace_knowledge(sample_cache(&["AST"])).unwrap();
    let library = db.list_knowledge_libraries().unwrap().remove(0);
    let edit = |aliases| db.revise_term(&library.id, "AST", "语法树", aliases);
    edit(vec!["Syntax Tree".into()]).unwrap();
    assert!(edit(vec!["ast".into()]).is_err());
    assert!(edit(vec!["--flag".into()]).is_err());
    let stored = db.load_knowledge().unwrap().unwrap();
    assert_eq!(stored.entries[0].translation, "语法树");
    assert_eq!(stored.entries[0].aliases, ["Syntax Tree"]);
    assert_eq!(
        stored.entries[0].source_urls,
        library.cache.entries[0].source_urls
    );
    assert_eq!(stored.updated_at, library.cache.updated_at);
}
