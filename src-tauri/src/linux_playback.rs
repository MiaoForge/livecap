// WebKitGTK may abort its entire web process when autoaudiosink is missing,
// even for metadata-only loads. Use the same sound server as capture.
use pulse::{
    def::BufferAttr,
    sample::{Format, Spec},
    stream::Direction,
};
use pulse_simple::Simple;
use std::sync::Mutex;
use tauri::{
    Manager, Resource, Webview,
    ipc::{InvokeBody, Request},
};

const ERROR: &str = "无法播放录音，请检查 PipeWire-Pulse 或 PulseAudio 服务。";

struct Output(Mutex<Simple>);
impl Resource for Output {}

fn connect(rate: u32) -> Result<Simple, &'static str> {
    if !(8000..=96000).contains(&rate) {
        return Err("不支持此录音采样率。");
    }
    let spec = Spec {
        format: Format::FLOAT32NE,
        channels: 1,
        rate,
    };
    // Keep only 150 ms queued so seeking or pausing stays responsive.
    let buffer = BufferAttr {
        maxlength: u32::MAX,
        tlength: (rate * 150 / 1000) * 4,
        prebuf: u32::MAX,
        minreq: u32::MAX,
        fragsize: u32::MAX,
    };
    Simple::new(
        None,
        "Livecap",
        Direction::Playback,
        None,
        "Recording",
        &spec,
        None,
        Some(&buffer),
    )
    .map_err(|_| ERROR)
}

#[tauri::command]
pub async fn open_playback(webview: Webview, rate: u32) -> Result<u32, String> {
    let stream = tauri::async_runtime::spawn_blocking(move || connect(rate))
        .await
        .map_err(|_| ERROR)??;
    Ok(webview.resources_table().add(Output(Mutex::new(stream))))
}

#[tauri::command]
pub async fn write_playback(
    webview: Webview,
    request: Request<'_>,
) -> Result<f64, String> {
    let id = request
        .headers()
        .get("x-playback-id")
        .and_then(|v| v.to_str().ok()?.parse().ok())
        .ok_or(ERROR)?;
    let InvokeBody::Raw(data) = request.body() else {
        return Err(ERROR.into());
    };
    if data.is_empty() || data.len() > 38400 || data.len() % 4 != 0 {
        return Err(ERROR.into());
    }
    let output = webview
        .resources_table()
        .get::<Output>(id)
        .map_err(|_| ERROR)?;
    let bytes = data.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let stream = output.0.lock().map_err(|_| ERROR)?;
        stream.write(&bytes).map_err(|_| ERROR)?;
        let latency = stream.get_latency().map_err(|_| ERROR)?;
        Ok(latency.0 as f64 / 1000.0)
    })
    .await
    .map_err(|_| ERROR)?
}

#[tauri::command]
pub async fn close_playback(
    webview: Webview,
    id: u32,
    drain: bool,
) -> Result<(), String> {
    let output = webview
        .resources_table()
        .take::<Output>(id)
        .map_err(|_| ERROR)?;
    tauri::async_runtime::spawn_blocking(move || {
        let stream = output.0.lock().map_err(|_| ERROR)?;
        if drain {
            stream.drain()
        } else {
            stream.flush()
        }
        .map_err(|_| ERROR.to_string())
    })
    .await
    .map_err(|_| ERROR)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_sample_rates_before_connecting() {
        assert!(connect(0).is_err());
        assert!(connect(96001).is_err());
    }

    #[test]
    #[ignore = "requires scripts/test-linux-audio.sh"]
    fn plays_and_discards_queued_samples() {
        let output = connect(24000).unwrap();
        output.write(&[0; 9600]).unwrap();
        output.flush().unwrap();
        output.write(&[0; 19200]).unwrap();
        output.drain().unwrap();
    }
}
