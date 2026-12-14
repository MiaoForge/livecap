use crate::records::SessionMode;
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_global_shortcut::{GlobalShortcut, ShortcutState};

const COPY: &str = "Ctrl+Alt+KeyC";
const FREEZE: &str = "Ctrl+Alt+KeyF";

pub struct SessionShortcuts<'a>(&'a AppHandle, Vec<&'static str>);

impl<'a> SessionShortcuts<'a> {
    pub fn register(app: &'a AppHandle, mode: SessionMode) -> Self {
        let mut guard = Self(app, Vec::new());
        let Some(manager) = app.try_state::<GlobalShortcut<Wry>>() else {
            return guard;
        };
        for (key, action) in [(COPY, "copy"), (FREEZE, "freeze")] {
            if key == FREEZE && mode != SessionMode::Subtitle {
                continue;
            }
            let result = manager.on_shortcut(key, move |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    let _ = app.emit_to("captions", "caption-action", action);
                }
            });
            if result.is_ok() {
                guard.1.push(key);
            } else {
                let _ = app.emit(
                    "session-warning",
                    format!("全局快捷键 {key} 不可用，请使用字幕窗按钮。"),
                );
            }
        }
        guard
    }
}

impl Drop for SessionShortcuts<'_> {
    fn drop(&mut self) {
        if let Some(manager) = self.0.try_state::<GlobalShortcut<Wry>>() {
            for key in self.1.drain(..) {
                let _ = manager.unregister(key);
            }
        }
    }
}

#[tauri::command]
pub fn copy_caption(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard()
        .write_text(text)
        .map_err(|_| "无法复制字幕。".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri_plugin_global_shortcut::Shortcut;

    #[test]
    fn distinct_global_accelerators_parse() {
        let copy = COPY.parse::<Shortcut>().unwrap();
        let freeze = FREEZE.parse::<Shortcut>().unwrap();
        assert_ne!(copy.id(), freeze.id());
    }
}
