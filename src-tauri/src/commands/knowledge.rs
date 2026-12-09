use crate::{
    commands::shell::open_shell_item,
    credentials::Credentials,
    knowledge::{
        Generation, KnowledgeCache, KnowledgeLibrary, KnowledgeRequest,
    },
    knowledge_generate, openai_responses, session,
    storage::Storage,
    transcript::Provider,
};
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub fn load_knowledge(
    storage: State<'_, Storage>,
) -> Result<Option<KnowledgeCache>, String> {
    storage.load_knowledge()
}

#[tauri::command]
pub fn list_knowledge_libraries(
    storage: State<'_, Storage>,
) -> Result<Vec<KnowledgeLibrary>, String> {
    storage.list_knowledge_libraries()
}

#[tauri::command]
pub async fn generate_knowledge(
    app: AppHandle,
    storage: State<'_, Storage>,
    credentials: State<'_, Credentials>,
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
    let mut ticket = generation.begin()?;
    let key = credentials
        .get(Provider::Openai)?
        .ok_or("请先保存 OpenAI API Key。")?;
    let authorization = session::authorization(&key)?;
    drop(key);
    let mut cache = ticket
        .wait(knowledge_generate::generate(
            openai_responses::ENDPOINT,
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
    let saved = ticket.commit(|| storage.replace_knowledge(cache))?;
    let _ = app.emit("usage-updated", ());
    Ok(saved)
}

#[tauri::command]
pub fn cancel_knowledge(generation: State<'_, Generation>) {
    generation.cancel();
}

#[tauri::command]
pub fn set_knowledge_enabled(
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
pub fn remove_knowledge_entry(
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
pub fn clear_knowledge(
    storage: State<'_, Storage>,
    generation: State<'_, Generation>,
) -> Result<(), String> {
    generation.edit(|| storage.clear_knowledge())
}

#[tauri::command]
pub fn open_knowledge_source(
    storage: State<'_, Storage>,
    url: String,
) -> Result<(), String> {
    let libraries = storage.list_knowledge_libraries()?;
    let url = libraries
        .iter()
        .find_map(|library| library.cache.source_url(&url))
        .ok_or("来源链接不在已保存的知识库中。")?;
    open_shell_item(std::ffi::OsStr::new(url.as_str()))
}
