use crate::{
    commands::shell::open_shell_item,
    credentials::Credentials,
    knowledge::{
        Generation, KnowledgeCache, KnowledgeLibrary, KnowledgeRequest,
    },
    knowledge_generate, session,
    storage::Storage,
    transcript::Provider,
};
use tauri::{AppHandle, Emitter, Manager, State};

#[tauri::command]
pub async fn load_knowledge(
    storage: State<'_, Storage>,
) -> Result<Option<KnowledgeCache>, String> {
    storage.load_knowledge()
}

#[tauri::command]
pub async fn list_knowledge_libraries(
    storage: State<'_, Storage>,
) -> Result<Vec<KnowledgeLibrary>, String> {
    storage.list_knowledge_libraries()
}

#[tauri::command]
pub async fn generate_knowledge(
    app: AppHandle,
    generation: State<'_, Generation>,
    mut request: KnowledgeRequest,
    consent: bool,
) -> Result<KnowledgeCache, String> {
    if !consent {
        return Err(
            "请确认同意发送领域、关注范围和参考链接以生成知识缓存。".into()
        );
    }
    request.validate()?;
    let model = app.state::<Storage>().load_settings()?.knowledge_model;
    let mut ticket = generation.begin()?;
    let key_app = app.clone();
    let key = tauri::async_runtime::spawn_blocking(move || {
        key_app.state::<Credentials>().get(Provider::Openai)
    })
    .await
    .map_err(|_| "无法读取 OpenAI API Key。")??
    .ok_or("请先保存 OpenAI API Key。")?;
    let authorization = session::authorization(&key)?;
    drop(key);
    let mut cache = ticket
        .wait(knowledge_generate::generate(
            model.target(),
            authorization,
            &request,
            |progress| {
                let _ = app.emit("knowledge-progress", progress);
            },
        ))
        .await?;
    cache.domain = request.domain;
    cache.focus = request.focus;
    let _ = app.emit(
        "knowledge-progress",
        knowledge_generate::KnowledgeProgress::new("saving", None, 0, 1),
    );
    let save_app = app.clone();
    let saved = tauri::async_runtime::spawn_blocking(move || {
        save_app.state::<Generation>().commit_active(|| {
            save_app.state::<Storage>().replace_knowledge(cache)
        })
    })
    .await
    .map_err(|_| "无法写入本地知识库。")??;
    drop(ticket);
    let _ = app.emit("usage-updated", ());
    Ok(saved)
}

#[tauri::command]
pub async fn cancel_knowledge(
    generation: State<'_, Generation>,
) -> Result<(), String> {
    generation.cancel();
    Ok(())
}

#[tauri::command]
pub async fn set_knowledge_enabled(
    storage: State<'_, Storage>,
    generation: State<'_, Generation>,
    enabled: bool,
    library_id: Option<String>,
) -> Result<KnowledgeCache, String> {
    generation.edit(|| {
        if let Some(id) = library_id {
            return storage.edit_knowledge_library(&id, enabled);
        }
        storage.edit_knowledge(|cache| {
            cache.enabled = enabled && !cache.entries.is_empty()
        })
    })
}

#[tauri::command]
pub async fn remove_knowledge_entry(
    storage: State<'_, Storage>,
    generation: State<'_, Generation>,
    term: String,
) -> Result<KnowledgeCache, String> {
    let term = term.trim().to_lowercase();
    generation.edit(|| {
        storage.edit_knowledge(|cache| {
            cache
                .entries
                .retain(|entry| entry.term.trim().to_lowercase() != term);
            cache.enabled &= !cache.entries.is_empty();
        })
    })
}

#[tauri::command]
pub async fn clear_knowledge(
    storage: State<'_, Storage>,
    generation: State<'_, Generation>,
) -> Result<(), String> {
    generation.edit(|| storage.clear_knowledge())
}

#[tauri::command]
pub async fn open_knowledge_source(
    storage: State<'_, Storage>,
    url: String,
) -> Result<(), String> {
    let libraries = storage.list_knowledge_libraries()?;
    let url = libraries
        .iter()
        .find_map(|library| library.cache.source_url(&url))
        .ok_or("来源链接不在已保存的知识库中。")?
        .to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        open_shell_item(std::ffi::OsStr::new(url.as_str()))
    })
    .await
    .map_err(|_| "无法打开来源链接。".to_string())?
}

#[tauri::command]
pub async fn revise_term(
    storage: State<'_, Storage>,
    generation: State<'_, Generation>,
    library_id: String,
    term: String,
    translation: String,
    aliases: Vec<String>,
) -> Result<KnowledgeCache, String> {
    generation
        .edit(|| storage.revise_term(&library_id, &term, &translation, aliases))
}
