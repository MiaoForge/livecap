pub mod knowledge;
pub mod records;
pub mod session;
pub mod settings;
pub mod shell;

use serde::Serialize;
use tauri::{AppHandle, State};

pub struct CaptionWindowPlacement {
    pub(crate) compositor_managed: bool,
}

impl CaptionWindowPlacement {
    pub fn detect() -> Self {
        #[cfg(target_os = "linux")]
        let compositor_managed = {
            use gtk::gdk::{Display, prelude::DisplayExtManual};
            Display::default()
                .is_some_and(|display| display.backend().is_wayland())
        };
        #[cfg(not(target_os = "linux"))]
        let compositor_managed = false;
        Self { compositor_managed }
    }
}

#[derive(Serialize)]
pub struct AppUpdateInfo {
    version: String,
    configured: bool,
}

#[tauri::command]
pub fn caption_window_uses_compositor(
    placement: State<'_, CaptionWindowPlacement>,
) -> bool {
    placement.compositor_managed
}

#[tauri::command]
pub fn app_update_info(app: AppHandle) -> AppUpdateInfo {
    AppUpdateInfo {
        version: app.package_info().version.to_string(),
        configured: updater_configured(&app),
    }
}

pub fn updater_configured(app: &AppHandle) -> bool {
    app.config().plugins.0.get("updater").is_some_and(|value| {
        value
            .get("pubkey")
            .and_then(|key| key.as_str())
            .is_some_and(|key| !key.trim().is_empty())
            && value
                .get("endpoints")
                .and_then(|urls| urls.as_array())
                .is_some_and(|urls| !urls.is_empty())
    })
}
