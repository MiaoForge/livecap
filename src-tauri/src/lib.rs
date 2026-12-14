mod audio;
mod audio_feed;
mod audio_mixer;
mod commands;
mod credentials;
mod knowledge;
mod knowledge_documents;
mod knowledge_generate;
mod language;
#[cfg(target_os = "linux")]
mod linux_playback;
mod live_summary;
mod luna;
mod openai;
mod openai_responses;
mod record_ai;
mod recording_stream;
mod records;
mod session;
mod shortcuts;
mod soniox;
mod storage;
mod terms;
mod tls;
mod transcript;
mod transcript_segments;
mod usage;

use commands::CaptionWindowPlacement;
use credentials::Credentials;
use knowledge::Generation;
use records::RecordingsDirectory;
use session::Sessions;
use storage::Storage;
use tauri::{Manager, WindowEvent};

pub fn run() {
    tls::initialize();
    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol(
            "recording",
            recording_stream::handle,
        )
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(Sessions::default())
        .manage(Generation::default())
        .setup(|app| {
            let placement = CaptionWindowPlacement::detect();
            if !placement.compositor_managed {
                // Registration can fail on desktops without a hotkey service.
                let _ = app.handle().plugin(
                    tauri_plugin_global_shortcut::Builder::new().build(),
                );
            }
            app.manage(placement);
            if commands::updater_configured(app.handle()) {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            let directory = app.path().app_local_data_dir()?;
            let recordings = directory.join("recordings");
            std::fs::create_dir_all(&recordings)?;
            app.manage(Credentials::with_fallback(
                directory.join("credentials.json"),
            ));
            let storage = Storage::open(&directory.join("livecap.sqlite3"))?;
            app.manage(RecordingsDirectory(recordings));
            app.manage(storage);
            Ok(())
        })
        .on_window_event(|window, event| match (window.label(), event) {
            ("captions", WindowEvent::CloseRequested { api, .. }) => {
                api.prevent_close();
                let _ = window.hide();
            }
            ("main", WindowEvent::CloseRequested { api, .. }) => {
                if window
                    .state::<Sessions>()
                    .close_when_stopped(window.app_handle())
                {
                    api.prevent_close();
                }
            }
            ("main", WindowEvent::Destroyed) => {
                window.state::<Generation>().cancel();
                window.state::<Sessions>().stop(window.app_handle());
                if let Some(captions) =
                    window.app_handle().get_webview_window("captions")
                {
                    let _ = captions.destroy();
                }
            }
            _ => (),
        })
        .invoke_handler(tauri::generate_handler![
            shortcuts::copy_caption,
            commands::caption_window_uses_compositor,
            commands::app_update_info,
            commands::settings::load_settings,
            commands::settings::save_settings,
            commands::settings::has_api_key,
            commands::settings::save_api_key,
            commands::settings::delete_api_key,
            commands::session::start_session,
            commands::session::stop_session,
            commands::session::set_meeting_paused,
            commands::session::dismiss_learned_term,
            commands::knowledge::load_knowledge,
            commands::knowledge::list_knowledge_libraries,
            commands::knowledge::generate_knowledge,
            commands::knowledge::cancel_knowledge,
            commands::knowledge::set_knowledge_enabled,
            commands::knowledge::revise_term,
            commands::knowledge::remove_knowledge_entry,
            commands::knowledge::clear_knowledge,
            commands::knowledge::open_knowledge_source,
            commands::records::recover_meetings,
            commands::records::list_records,
            commands::records::search_records,
            commands::records::delete_record,
            commands::records::list_usage,
            commands::records::list_knowledge_usage,
            commands::records::storage_info,
            commands::records::open_storage_folder,
            commands::records::get_record,
            commands::records::save_record_draft,
            commands::records::update_record,
            commands::records::read_record_audio,
            #[cfg(target_os = "linux")]
            linux_playback::open_playback,
            #[cfg(target_os = "linux")]
            linux_playback::write_playback,
            #[cfg(target_os = "linux")]
            linux_playback::close_playback,
            commands::records::generate_record_notes,
            commands::records::ask_record,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Livecap");
}
