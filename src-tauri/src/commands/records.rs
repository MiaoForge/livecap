use crate::{
    commands::shell::open_shell_item,
    openai_responses, record_ai,
    records::{
        self, AudioChunk, RecordDetail, RecordPatch, RecordSummary,
        RecordingsDirectory, StorageInfo, UsageEntry,
    },
    session,
    storage::{KnowledgeUsageEntry, Storage},
};
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub fn delete_record(
    storage: State<'_, Storage>,
    directory: State<'_, RecordingsDirectory>,
    id: i64,
) -> Result<(), String> {
    storage.delete_record(id, &directory.0)
}

#[tauri::command]
pub fn list_records(
    storage: State<'_, Storage>,
) -> Result<Vec<RecordSummary>, String> {
    storage.list_records()
}

#[tauri::command]
pub fn list_knowledge_usage(
    storage: State<'_, Storage>,
) -> Result<Vec<KnowledgeUsageEntry>, String> {
    storage.list_knowledge_usage()
}

#[tauri::command]
pub fn list_usage(
    storage: State<'_, Storage>,
) -> Result<Vec<UsageEntry>, String> {
    storage.list_usage()
}

#[tauri::command]
pub fn storage_info(
    directory: State<'_, RecordingsDirectory>,
) -> Result<StorageInfo, String> {
    directory.info()
}

#[tauri::command]
pub fn open_storage_folder(
    directory: State<'_, RecordingsDirectory>,
) -> Result<(), String> {
    open_shell_item(directory.data_directory()?.as_os_str())
}

#[tauri::command]
pub fn get_record(
    storage: State<'_, Storage>,
    id: i64,
) -> Result<RecordDetail, String> {
    storage.get_record(id)
}

#[tauri::command]
pub fn update_record(
    storage: State<'_, Storage>,
    id: i64,
    patch: RecordPatch,
) -> Result<RecordDetail, String> {
    storage.update_record(id, patch)
}

#[tauri::command]
pub fn read_record_audio(
    storage: State<'_, Storage>,
    directory: State<'_, RecordingsDirectory>,
    id: i64,
    offset: u64,
    length: usize,
) -> Result<AudioChunk, String> {
    let name = storage.record_audio_file(id)?;
    records::read_audio(&directory.0, &name, offset, length)
}

#[tauri::command]
pub async fn generate_record_notes(
    app: AppHandle,
    storage: State<'_, Storage>,
    id: i64,
    consent: bool,
) -> Result<RecordDetail, String> {
    require_record_consent(consent)?;
    summarize_record(&app, &storage, id, true).await
}

pub async fn summarize_record(
    app: &AppHandle,
    storage: &Storage,
    id: i64,
    include_notes: bool,
) -> Result<RecordDetail, String> {
    let record = storage.get_record(id)?;
    let input = record_ai::Input::from_record(&record)?;
    let language = match record.target_language {
        Some(language) => language,
        None => storage.load_settings()?.target_language,
    };
    let auth = session::openai_authorization(app)?;
    let (result, usage) = record_ai::summarize(
        openai_responses::ENDPOINT,
        auth,
        input,
        language,
        include_notes,
    )
    .await;
    let generated = result
        .as_ref()
        .ok()
        .map(|insights| (&record, insights, language));
    let saved = storage.save_record_analysis(id, generated, usage)?;
    let _ = app.emit("records-updated", serde_json::json!({ "id": id }));
    let _ = app.emit("usage-updated", ());
    result.map(|_| saved)
}

#[tauri::command]
pub async fn ask_record(
    app: AppHandle,
    storage: State<'_, Storage>,
    id: i64,
    question: String,
    consent: bool,
) -> Result<record_ai::Answer, String> {
    require_record_consent(consent)?;
    let question = question.trim();
    if question.is_empty() || question.chars().count() > 1000 {
        return Err("问题需在 1 到 1000 字之间。".into());
    }
    let record = storage.get_record(id)?;
    let input = record_ai::Input::from_record(&record)?;
    let auth = session::openai_authorization(&app)?;
    let (result, usage) = record_ai::ask_question(
        openai_responses::ENDPOINT,
        auth,
        input,
        question,
    )
    .await;
    storage.save_record_analysis(id, None, usage)?;
    let _ = app.emit("records-updated", serde_json::json!({ "id": id }));
    let _ = app.emit("usage-updated", ());
    result.map(|answer| record_ai::Answer { answer })
}

fn require_record_consent(consent: bool) -> Result<(), String> {
    if consent {
        Ok(())
    } else {
        Err("请先确认同意将记录文字发送给 OpenAI。".into())
    }
}
