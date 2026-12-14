use crate::{
    audio,
    credentials::Credentials,
    records::SessionMode,
    session::Sessions,
    storage::{Settings, Storage},
    transcript::Provider,
};
use tauri::{AppHandle, State};

#[derive(serde::Deserialize)]
pub struct SessionPermissions {
    microphone: bool,
    live: bool,
    archive: bool,
    notes: bool,
    learn: bool,
}

impl SessionPermissions {
    // Settings or available keys can change while the dialog is open.
    // Never expand the set of tasks shown at confirmation.
    fn restrict(self, settings: &mut Settings) {
        settings.meeting_microphone &= self.microphone;
        settings.live_meeting_summary &= self.live;
        settings.auto_analyze_meeting &= self.archive;
        settings.auto_generate_meeting_notes &=
            self.notes && settings.auto_analyze_meeting;
        settings.auto_learn_meeting_terms &=
            self.learn && settings.auto_analyze_meeting;
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn start_session(
    app: AppHandle,
    storage: State<'_, Storage>,
    credentials: State<'_, Credentials>,
    sessions: State<'_, Sessions>,
    consent: bool,
    permissions: SessionPermissions,
    provider: Provider,
    session_id: String,
    mode: Option<SessionMode>,
    meeting_topic: Option<String>,
) -> Result<(), String> {
    let mode = mode.unwrap_or_default();
    if !consent {
        return Err(match mode {
            SessionMode::Subtitle => "请确认同意将系统音频发送给所选服务。",
            SessionMode::Meeting => {
                "请确认同意保存录音并将系统音频发送给所选服务。"
            }
        }
        .into());
    }
    let mut settings = storage.load_settings()?;
    permissions.restrict(&mut settings);
    if settings.provider != provider {
        return Err("服务设置已更改，请重新确认后开始。".into());
    }
    if session_id.is_empty() || session_id.len() > 100 {
        return Err("会话标识无效。".into());
    }
    let topic = meeting_topic.as_deref().unwrap_or_default().trim();
    if topic.chars().count() > 160 || topic.chars().any(char::is_control) {
        return Err("会议主题须为不超过 160 个字符的单行文字。".into());
    }
    let key = credentials
        .get(provider)?
        .ok_or_else(|| format!("请先保存 {} API Key。", provider.label()))?;
    let cache = if settings.target_language.supports_knowledge() {
        storage.active_knowledge(topic)?
    } else {
        None
    };
    let meeting_topic = (mode == SessionMode::Meeting).then_some(topic);
    let include_microphone = settings.captures_microphone(mode);
    tauri::async_runtime::spawn_blocking(move || {
        audio::request_access(include_microphone)
    })
    .await
    .map_err(|_| "无法请求音频采集权限。")??;
    sessions.start(app, settings, &key, session_id, cache, meeting_topic)
}

#[tauri::command]
pub async fn set_meeting_paused(
    app: AppHandle,
    sessions: State<'_, Sessions>,
    paused: bool,
) -> Result<(), String> {
    sessions.set_paused(&app, paused)
}

#[tauri::command]
pub async fn stop_session(
    app: AppHandle,
    sessions: State<'_, Sessions>,
) -> Result<(), String> {
    sessions.stop(&app);
    Ok(())
}

#[tauri::command]
pub async fn dismiss_learned_term(
    sessions: State<'_, Sessions>,
    session_id: String,
    term: String,
) -> Result<(), String> {
    sessions.dismiss_term(&session_id, &term)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn consent_caps_saved_preferences_even_when_keys_change() {
        let mut settings = Settings {
            auto_learn_meeting_terms: true,
            ..Settings::default()
        };
        SessionPermissions {
            microphone: false,
            live: false,
            archive: false,
            notes: true,
            learn: true,
        }
        .restrict(&mut settings);
        assert!(!settings.meeting_microphone);
        assert!(!settings.live_meeting_summary);
        assert!(!settings.auto_analyze_meeting);
        assert!(!settings.auto_generate_meeting_notes);
        assert!(!settings.auto_learn_meeting_terms);
    }
}
