use super::*;
use crate::audio_feed::Packet;
use std::{
    f64::consts::TAU,
    io::Write,
    process::{Child, Command, Stdio},
};
use tokio::sync::mpsc;

const SYSTEM_SINK: &str = "livecap_test_output";
const MICROPHONE_FEED: &str = "livecap_test_input_feed";
const MICROPHONE: &str = "livecap_test_microphone";
const SYSTEM_TONE: f64 = 500.0;
const MIC_TONE: f64 = 1_000.0;
const PAUSED_TONE: f64 = 1_500.0;

#[test]
fn cancellation_before_start_never_opens_a_stream() {
    let (ready, mut readiness) = oneshot::channel();
    let (packets, _received) = mpsc::channel(1);
    assert_eq!(
        capture(
            16_000,
            true,
            Arc::new(AtomicBool::new(true)),
            ready,
            Arc::new(AudioFeed::new(packets)),
            |_, _| panic!("cancelled capture must not emit audio"),
        ),
        Ok(())
    );
    assert_eq!(
        readiness.try_recv(),
        Err(oneshot::error::TryRecvError::Closed)
    );
}

#[test]
#[ignore = "requires the isolated PipeWire fixtures from scripts/test-linux-audio.sh"]
fn captures_default_playback_and_optional_mic_and_discards_audio_during_pause()
{
    assert!(std::env::var("PULSE_SERVER").is_ok());
    assert_eq!(pactl(&["get-default-sink"]).trim(), SYSTEM_SINK);
    assert_eq!(pactl(&["get-default-source"]).trim(), MICROPHONE);
    assert_eq!(request_access(false), Ok(()));
    assert_eq!(request_access(true), Ok(()));

    pactl(&["set-default-source", "livecap_test_output.monitor"]);
    assert_eq!(request_access(true), Err(MIC_ERROR));
    assert_eq!(request_access(false), Ok(()));
    pactl(&["set-default-source", MICROPHONE]);

    for (rate, include_microphone) in [(16_000, false), (24_000, true)] {
        let (ready, readiness) = oneshot::channel();
        let (packets, mut received) = mpsc::channel(64);
        let audio = Arc::new(AudioFeed::new(packets));
        let stop = Arc::new(AtomicBool::new(false));
        let worker = {
            let audio = audio.clone();
            let stop = stop.clone();
            thread::spawn(move || {
                capture(
                    rate,
                    include_microphone,
                    stop,
                    ready,
                    audio.clone(),
                    |pcm, generation| {
                        audio.forward(pcm, generation, |_| Ok(()))
                    },
                )
            })
        };
        if readiness.blocking_recv().is_err() {
            panic!("capture failed to start: {:?}", worker.join().unwrap());
        }

        let _system_tone = Tone::play(SYSTEM_SINK, SYSTEM_TONE);
        let _microphone_tone = Tone::play(MICROPHONE_FEED, MIC_TONE);
        let mut matching_frames = 0;
        for _ in 0..100 {
            let Packet::Pcm(pcm) = next_packet(&mut received) else {
                panic!("unexpected session boundary");
            };
            assert_eq!(pcm.len(), (rate / 50 * 2) as usize);
            if tone_level(&pcm, rate, SYSTEM_TONE) > 6_000.0 {
                let mic_level = tone_level(&pcm, rate, MIC_TONE);
                if include_microphone && mic_level < 3_500.0 {
                    continue;
                }
                if !include_microphone {
                    assert!(
                        mic_level < 750.0,
                        "subtitle capture contains microphone audio"
                    );
                }
                matching_frames += 1;
                if matching_frames == 8 {
                    break;
                }
            }
        }
        assert_eq!(matching_frames, 8, "could not capture expected tones");
        wait_for_stream_count(if include_microphone { 2 } else { 1 });

        if !include_microphone {
            drop(_system_tone);
            pactl(&["set-default-sink", MICROPHONE_FEED]);
            let switched = (0..140).any(|_| {
                let Packet::Pcm(pcm) = next_packet(&mut received) else {
                    panic!("unexpected pause");
                };
                tone_level(&pcm, rate, MIC_TONE) > 6000.0
                    && tone_level(&pcm, rate, SYSTEM_TONE) < 750.0
            });
            pactl(&["set-default-sink", SYSTEM_SINK]);
            assert!(switched, "capture did not follow default output");
        }
        if include_microphone {
            audio.set_paused(true).unwrap();
            while next_packet(&mut received) != Packet::Paused {}
            wait_for_stream_count(0);
            let paused_tone = Tone::play(SYSTEM_SINK, PAUSED_TONE);
            thread::sleep(Duration::from_millis(150));
            drop(paused_tone);
            thread::sleep(Duration::from_millis(100));
            assert_eq!(
                received.try_recv(),
                Err(mpsc::error::TryRecvError::Empty)
            );
            audio.set_paused(false).unwrap();
            assert_eq!(next_packet(&mut received), Packet::Resumed);
            let mut resumed = false;
            for _ in 0..100 {
                let Packet::Pcm(pcm) = next_packet(&mut received) else {
                    panic!("unexpected session boundary");
                };
                assert!(
                    tone_level(&pcm, rate, PAUSED_TONE) < 1_000.0,
                    "resumed capture replayed audio from the pause"
                );
                if tone_level(&pcm, rate, SYSTEM_TONE) > 2_000.0
                    && tone_level(&pcm, rate, MIC_TONE) > 2_000.0
                {
                    resumed = true;
                    break;
                }
            }
            assert!(resumed, "resumed capture did not reopen both inputs");
        }

        stop.store(true, Ordering::Release);
        assert_eq!(worker.join().unwrap(), Ok(()));
        wait_for_stream_count(0);
    }
}

fn next_packet(packets: &mut mpsc::Receiver<Packet>) -> Packet {
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        match packets.try_recv() {
            Ok(packet) => return packet,
            Err(mpsc::error::TryRecvError::Disconnected) => {
                panic!("capture ended early")
            }
            Err(mpsc::error::TryRecvError::Empty) => {
                assert!(
                    Instant::now() < deadline,
                    "capture stopped sending packets"
                );
                thread::sleep(POLL_INTERVAL);
            }
        }
    }
}

fn pactl(args: &[&str]) -> String {
    let output = Command::new("pactl").args(args).output().unwrap();
    assert!(output.status.success(), "{:?}", output.stderr);
    String::from_utf8(output.stdout).unwrap()
}

fn wait_for_stream_count(expected: usize) {
    let deadline = Instant::now() + Duration::from_secs(1);
    loop {
        let outputs: Vec<serde_json::Value> = serde_json::from_str(&pactl(&[
            "--format=json",
            "list",
            "source-outputs",
        ]))
        .unwrap();
        let count = outputs
            .iter()
            .filter(|output| {
                output["properties"]["application.name"] == "Livecap"
            })
            .count();
        if count == expected {
            return;
        }
        assert!(
            Instant::now() < deadline,
            "expected {expected} capture streams, found {count}"
        );
        thread::sleep(POLL_INTERVAL);
    }
}

struct Tone(Child);

impl Tone {
    fn play(sink: &str, frequency: f64) -> Self {
        let mut child = Command::new("pacat")
            .args([
                "--playback",
                "--raw",
                "--rate=48000",
                "--channels=1",
                "--format=s16le",
                "--latency-msec=20",
                "--device",
                sink,
            ])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        let mut stdin = child.stdin.take().unwrap();
        thread::spawn(move || {
            let pcm: Vec<u8> = (0..48_000)
                .flat_map(|sample| {
                    let phase = sample as f64 * TAU * frequency / 48_000.0;
                    ((phase.sin() * 8_000.0) as i16).to_le_bytes()
                })
                .collect();
            while stdin.write_all(&pcm).is_ok() {}
        });
        Self(child)
    }
}

impl Drop for Tone {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn tone_level(pcm: &[u8], rate: u32, frequency: f64) -> f64 {
    let (samples, _) = pcm.as_chunks::<2>();
    let (sin, cos) = samples.iter().enumerate().fold(
        (0.0, 0.0),
        |(sin, cos), (index, sample)| {
            let phase = index as f64 * TAU * frequency / f64::from(rate);
            let sample = f64::from(i16::from_le_bytes(*sample));
            (sin + sample * phase.sin(), cos + sample * phase.cos())
        },
    );
    2.0 * sin.hypot(cos) / samples.len() as f64
}
