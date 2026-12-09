use crate::{
    credentials::Credentials,
    session,
    storage::{Settings, Storage},
    transcript::Provider,
};
use tauri::State;

#[tauri::command]
pub fn load_settings(storage: State<'_, Storage>) -> Result<Settings, String> {
    storage.load_settings()
}

#[tauri::command]
pub fn save_settings(
    storage: State<'_, Storage>,
    settings: Settings,
) -> Result<(), String> {
    storage.save_settings(settings)
}

#[tauri::command]
pub fn has_api_key(
    credentials: State<'_, Credentials>,
    provider: Provider,
) -> Result<bool, String> {
    credentials.get(provider).map(|key| key.is_some())
}

#[tauri::command]
pub fn save_api_key(
    credentials: State<'_, Credentials>,
    provider: Provider,
    key: String,
) -> Result<(), String> {
    let key = key.trim();
    session::authorization(key)?;
    credentials.save(provider, key)
}

#[tauri::command]
pub fn delete_api_key(
    credentials: State<'_, Credentials>,
    provider: Provider,
) -> Result<(), String> {
    credentials.delete(provider)
}
