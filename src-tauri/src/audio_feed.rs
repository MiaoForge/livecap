use std::sync::Mutex;
use tokio::sync::mpsc;

#[derive(Debug, PartialEq, Eq)]
pub enum Packet {
    Pcm(Vec<u8>),
    Paused,
    Resumed,
}

struct State {
    paused: bool,
    generation: u64,
    sender: mpsc::Sender<Packet>,
}

/// Serializes pause boundaries with recording and provider delivery. Paused audio
/// is discarded before either consumer, keeping their sample timelines identical.
pub struct AudioFeed(Mutex<State>);

impl AudioFeed {
    pub fn new(sender: mpsc::Sender<Packet>) -> Self {
        Self(Mutex::new(State {
            paused: false,
            generation: 0,
            sender,
        }))
    }

    pub fn set_paused(&self, paused: bool) -> Result<(), &'static str> {
        let mut state = self.0.lock().map_err(|_| "无法读取录音状态。")?;
        if state.paused == paused {
            return Ok(());
        }
        let packet = if paused {
            Packet::Paused
        } else {
            Packet::Resumed
        };
        state
            .sender
            .try_send(packet)
            .map_err(|_| "无法切换录音状态，请稍后重试或结束会话。")?;
        state.paused = paused;
        state.generation = state.generation.wrapping_add(1);
        Ok(())
    }

    pub fn capture_state(&self) -> Result<(bool, u64), &'static str> {
        let state = self.0.lock().map_err(|_| "无法读取录音状态。")?;
        Ok((state.paused, state.generation))
    }

    /// Mixed packets carry the pause generation captured before mixing.
    pub fn forward(
        &self,
        packet: &[u8],
        generation: Option<u64>,
        record: impl FnOnce(&[u8]) -> Result<(), &'static str>,
    ) -> Result<bool, &'static str> {
        let state = self.0.lock().map_err(|_| "无法读取录音状态。")?;
        if state.sender.is_closed() {
            return Ok(false);
        }
        if state.paused
            || generation
                .is_some_and(|generation| generation != state.generation)
        {
            return Ok(true);
        }
        // Keep the pause boundary behind this packet even on a slow write.
        record(packet)?;
        match state.sender.try_send(Packet::Pcm(packet.to_vec())) {
            Ok(()) => Ok(true),
            Err(mpsc::error::TrySendError::Closed(_)) => Ok(false),
            Err(mpsc::error::TrySendError::Full(_)) => {
                Err("网络发送跟不上音频采集，已停止转写。")
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pause_discards_audio_for_both_recording_and_provider_and_preserves_boundaries()
     {
        let (tx, mut rx) = mpsc::channel(8);
        let feed = AudioFeed::new(tx);
        let mut recorded = Vec::new();
        feed.forward(&[1, 2], None, |bytes| {
            recorded.extend_from_slice(bytes);
            Ok(())
        })
        .unwrap();
        feed.set_paused(true).unwrap();
        feed.set_paused(true).unwrap();
        assert!(
            feed.forward(&[3, 4], None, |_| panic!(
                "paused audio must not be recorded"
            ))
            .unwrap()
        );
        feed.set_paused(false).unwrap();
        feed.forward(&[5, 6], None, |bytes| {
            recorded.extend_from_slice(bytes);
            Ok(())
        })
        .unwrap();
        assert_eq!(recorded, [1, 2, 5, 6]);
        assert_eq!(rx.try_recv().unwrap(), Packet::Pcm(vec![1, 2]));
        assert_eq!(rx.try_recv().unwrap(), Packet::Paused);
        assert_eq!(rx.try_recv().unwrap(), Packet::Resumed);
        assert_eq!(rx.try_recv().unwrap(), Packet::Pcm(vec![5, 6]));
        assert!(rx.try_recv().is_err());
        feed.set_paused(true).unwrap();
        drop(feed);
        assert_eq!(rx.try_recv().unwrap(), Packet::Paused);
        assert!(rx.blocking_recv().is_none());
    }

    #[test]
    fn pause_cannot_overtake_a_recording_write() {
        let (tx, mut rx) = mpsc::channel(2);
        let feed = AudioFeed::new(tx);
        std::thread::scope(|scope| {
            let (writing, started) = std::sync::mpsc::channel();
            let (done, paused) = std::sync::mpsc::channel();
            let shared = &feed;
            scope.spawn(move || {
                started.recv().unwrap();
                shared.set_paused(true).unwrap();
                done.send(()).unwrap();
            });
            feed.forward(&[1, 2], None, |_| {
                writing.send(()).unwrap();
                assert_eq!(
                    paused.recv_timeout(std::time::Duration::from_millis(30)),
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout)
                );
                Ok(())
            })
            .unwrap();
            paused
                .recv_timeout(std::time::Duration::from_secs(2))
                .unwrap();
        });
        assert_eq!(rx.try_recv(), Ok(Packet::Pcm(vec![1, 2])));
        assert_eq!(rx.try_recv(), Ok(Packet::Paused));
    }

    #[test]
    fn failed_pause_does_not_change_recording_state() {
        let (tx, mut rx) = mpsc::channel(1);
        let feed = AudioFeed::new(tx);
        feed.forward(&[1, 2], None, |_| Ok(())).unwrap();
        assert!(feed.set_paused(true).is_err());
        rx.try_recv().unwrap();
        feed.forward(&[3, 4], None, |_| Ok(())).unwrap();
        assert_eq!(rx.try_recv().unwrap(), Packet::Pcm(vec![3, 4]));
        drop(rx);
        assert!(
            !feed
                .forward(&[5, 6], None, |_| panic!(
                    "closed stream must not record"
                ))
                .unwrap()
        );
    }
    #[test]
    fn mixed_audio_from_before_a_pause_cannot_be_forwarded_after_resume() {
        let (tx, mut rx) = mpsc::channel(4);
        let feed = AudioFeed::new(tx);
        let (_, old_generation) = feed.capture_state().unwrap();
        feed.set_paused(true).unwrap();
        feed.set_paused(false).unwrap();
        assert!(
            feed.forward(&[1, 2], Some(old_generation), |_| panic!(
                "stale microphone audio must be discarded"
            ))
            .unwrap()
        );
        assert_eq!(rx.try_recv().unwrap(), Packet::Paused);
        assert_eq!(rx.try_recv().unwrap(), Packet::Resumed);
        assert!(rx.try_recv().is_err());
        let (_, current_generation) = feed.capture_state().unwrap();
        feed.forward(&[3, 4], Some(current_generation), |_| Ok(()))
            .unwrap();
        assert_eq!(rx.try_recv().unwrap(), Packet::Pcm(vec![3, 4]));
    }
}
