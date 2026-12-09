use crate::{
    credentials::Credentials,
    session,
    storage::{Settings, Storage},
    transcript::Provider,
};
use tauri::{AppHandle, Manager, State};

#[tauri::command]
pub async fn load_settings(
    storage: State<'_, Storage>,
) -> Result<Settings, String> {
    storage.load_settings()
}

#[tauri::command]
pub async fn save_settings(
    storage: State<'_, Storage>,
    settings: Settings,
) -> Result<(), String> {
    storage.save_settings(settings)
}

#[tauri::command]
pub async fn has_api_key(
    app: AppHandle,
    provider: Provider,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Credentials>()
            .get(provider)
            .map(|key| key.is_some())
    })
    .await
    .map_err(|_| "无法读取密钥状态。".to_string())?
}

#[tauri::command]
pub async fn save_api_key(
    app: AppHandle,
    provider: Provider,
    key: String,
) -> Result<(), String> {
    let key = key.trim().to_owned();
    session::authorization(&key)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Credentials>().save(provider, &key)
    })
    .await
    .map_err(|_| "无法保存密钥。".to_string())?
}

#[tauri::command]
pub async fn delete_api_key(
    app: AppHandle,
    provider: Provider,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Credentials>().delete(provider)
    })
    .await
    .map_err(|_| "无法删除密钥。".to_string())?
}
