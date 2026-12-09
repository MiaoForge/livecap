use crate::audio_feed::AudioFeed;
use std::sync::{Arc, atomic::AtomicBool};
use tokio::sync::oneshot;

const UNAVAILABLE: &str = "Linux 开发版暂不支持系统音频采集。";

pub fn request_access(_include_microphone: bool) -> Result<(), &'static str> {
    Err(UNAVAILABLE)
}

pub fn capture(
    _sample_rate: u32,
    include_microphone: bool,
    _stop: Arc<AtomicBool>,
    _ready: oneshot::Sender<()>,
    _audio: Arc<AudioFeed>,
    _on_packet: impl FnMut(&[u8], Option<u64>) -> Result<bool, &'static str>,
) -> Result<(), &'static str> {
    request_access(include_microphone)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unavailable_capture_reports_an_error_without_signaling_ready_or_emitting_audio() {
        for include_microphone in [false, true] {
            let (ready, mut readiness) = oneshot::channel();
            let (packets, mut received) = tokio::sync::mpsc::channel(1);
            assert_eq!(request_access(include_microphone), Err(UNAVAILABLE));
            assert_eq!(
                capture(
                    16_000,
                    include_microphone,
                    Arc::new(AtomicBool::new(false)),
                    ready,
                    Arc::new(AudioFeed::new(packets)),
                    |_, _| panic!("unavailable capture cannot emit audio"),
                ),
                Err(UNAVAILABLE)
            );
            assert_eq!(
                readiness.try_recv(),
                Err(oneshot::error::TryRecvError::Closed)
            );
            assert_eq!(
                received.try_recv(),
                Err(tokio::sync::mpsc::error::TryRecvError::Disconnected)
            );
        }
    }
}
