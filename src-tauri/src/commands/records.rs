use crate::{
    commands::shell::open_shell_item,
    record_ai,
    records::{
        self, RecordDetail, RecordListItem, RecordPatch, RecordingsDirectory,
        StorageInfo, UsageEntry,
    },
    session,
    storage::{KnowledgeUsageEntry, RecoveryReport, Storage},
};
use tauri::{AppHandle, Emitter, Manager, State};

#[tauri::command]
pub async fn recover_meetings(
    app: AppHandle,
) -> Result<RecoveryReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Storage>()
            .recover_meetings(&app.state::<RecordingsDirectory>().0)
    })
    .await
    .map_err(|_| "无法检查未完成的会议。".into())
}

#[tauri::command]
pub async fn delete_record(
    storage: State<'_, Storage>,
    directory: State<'_, RecordingsDirectory>,
    id: i64,
) -> Result<bool, String> {
    storage.delete_record(id, &directory.0)
}

#[tauri::command]
pub async fn list_records(
    storage: State<'_, Storage>,
) -> Result<Vec<RecordListItem>, String> {
    storage.list_records()
}

#[tauri::command]
pub async fn list_knowledge_usage(
    storage: State<'_, Storage>,
) -> Result<Vec<KnowledgeUsageEntry>, String> {
    storage.list_knowledge_usage()
}

#[tauri::command]
pub async fn list_usage(
    storage: State<'_, Storage>,
) -> Result<Vec<UsageEntry>, String> {
    storage.list_usage()
}

#[tauri::command]
pub async fn storage_info(app: AppHandle) -> Result<StorageInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<RecordingsDirectory>().info()
    })
    .await
    .map_err(|_| "无法读取存储信息。".to_string())?
}

#[tauri::command]
pub async fn open_storage_folder(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let directory = app.state::<RecordingsDirectory>();
        let dir = directory.data_directory()?;
        open_shell_item(dir.as_os_str())
    })
    .await
    .map_err(|_| "无法打开存储目录。".to_string())?
}

#[tauri::command]
pub async fn get_record(
    storage: State<'_, Storage>,
    id: i64,
) -> Result<RecordDetail, String> {
    storage.get_record(id)
}

#[tauri::command]
pub async fn save_record_draft(
    storage: State<'_, Storage>,
    id: i64,
    draft: records::RecordDraft,
) -> Result<(), String> {
    storage.save_draft(id, draft)
}

#[tauri::command]
pub async fn update_record(
    storage: State<'_, Storage>,
    id: i64,
    patch: RecordPatch,
) -> Result<RecordDetail, String> {
    storage.update_record(id, patch)
}

#[tauri::command]
pub async fn read_record_audio(
    app: AppHandle,
    id: i64,
    offset: u64,
    length: usize,
) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let name = app.state::<Storage>().record_audio_file(id)?;
        let directory = &app.state::<RecordingsDirectory>().0;
        records::read_audio(directory, &name, offset, length)
            .map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|_| "无法读取录音文件。".to_string())?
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
    let _lock =
        storage.begin_analysis(&app.state::<RecordingsDirectory>().0, id)?;
    let _ = app.emit(
        "record-summary-status",
        serde_json::json!({"id":id,"running":true}),
    );
    let outcome = analyze_record(app, storage, id, include_notes).await;
    if outcome.is_err() {
        let _ = storage.fail_analysis(id);
    }
    let _ = app.emit(
        "record-summary-status",
        serde_json::json!({
            "id":id,"running":false,"error":outcome.as_ref().err()
        }),
    );
    outcome
}

async fn analyze_record(
    app: &AppHandle,
    storage: &Storage,
    id: i64,
    include_notes: bool,
) -> Result<RecordDetail, String> {
    let record = storage.get_record(id)?;
    let input = record_ai::Input::from_record(&record)?;
    let settings = storage.load_settings()?;
    let language = record.target_language.unwrap_or(settings.target_language);
    let auth = session::openai_authorization(app)?;
    let (insights, usage) = record_ai::summarize(
        settings.analysis_model.target(),
        auth,
        input,
        language,
        include_notes,
        |usage, done, total| {
            let latest = storage.save_record_analysis(id, None, usage)?;
            let _ = app.emit("usage-updated", ());
            if total == 0 {
                return Ok(());
            }
            if latest.notes != record.notes
                || latest.transcript_text != record.transcript_text
            {
                return Err("原文或纪要已修改，已停止后续分段请求。".into());
            }
            let _ = app.emit(
                "record-summary-status",
                serde_json::json!({
                    "id":id,"running":true,"done":done,"total":total
                }),
            );
            Ok(())
        },
    )
    .await?;
    let saved = storage.save_record_analysis(
        id,
        Some((&record, &insights, language)),
        usage,
    )?;
    let _ = app.emit("records-updated", serde_json::json!({ "id": id }));
    let _ = app.emit("usage-updated", ());
    Ok(saved)
}

#[tauri::command]
pub async fn ask_record(
    app: AppHandle,
    storage: State<'_, Storage>,
    id: i64,
    question: String,
    history: Option<record_ai::History>,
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
        storage.load_settings()?.analysis_model.target(),
        auth,
        input,
        question,
        history.unwrap_or_default(),
    )
    .await;
    storage.save_record_analysis(id, None, usage)?;
    let _ = app.emit("records-updated", serde_json::json!({ "id": id }));
    let _ = app.emit("usage-updated", ());
    result
}

fn require_record_consent(consent: bool) -> Result<(), String> {
    if consent {
        Ok(())
    } else {
        Err("请先确认同意将记录文字发送给 OpenAI。".into())
    }
}

#[tauri::command]
pub async fn search_records(
    app: AppHandle,
    query: String,
) -> Result<Vec<i64>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Storage>().search_records(&query)
    })
    .await
    .map_err(|_| "无法搜索会议记录。".to_string())?
}
