use crate::{
    audio_feed::AudioFeed,
    audio_mixer::{Mixer, Source},
};
use pulse::{
    callbacks::ListResult,
    context::{Context, FlagSet as ContextFlags, State as ContextState},
    def::BufferAttr,
    mainloop::standard::{IterateResult, Mainloop},
    operation::State as OperationState,
    sample::{Format, Spec},
    stream::{
        FlagSet as StreamFlags, PeekResult, State as StreamState, Stream,
    },
};
use std::{
    cell::Cell,
    rc::Rc,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use tokio::sync::oneshot;

const SERVER_ERROR: &str = "无法连接 Linux 音频服务。请检查 PipeWire-Pulse 或 PulseAudio 是否正在运行。";
const SYSTEM_ERROR: &str =
    "无法采集 Linux 系统音频。请检查默认播放设备，重新开始会话。";
const MIC_ERROR: &str =
    "无法采集 Linux 麦克风音频。请检查默认输入设备，或关闭会议的麦克风选项。";
const FORMAT_ERROR: &str = "Linux 音频服务返回了不完整的 PCM 数据。";
const OPEN_TIMEOUT: Duration = Duration::from_secs(2);
const POLL_INTERVAL: Duration = Duration::from_millis(5);
const FRAME_INTERVAL: Duration = Duration::from_millis(20);

enum CaptureError {
    Stopped,
    Audio(&'static str),
}

impl From<&'static str> for CaptureError {
    fn from(message: &'static str) -> Self {
        Self::Audio(message)
    }
}

type CaptureResult<T> = Result<T, CaptureError>;

struct AudioServer<'a> {
    context: Context,
    mainloop: Mainloop,
    stop: &'a AtomicBool,
}

impl<'a> AudioServer<'a> {
    fn connect(stop: &'a AtomicBool, deadline: Instant) -> CaptureResult<Self> {
        if stop.load(Ordering::Acquire) {
            return Err(CaptureError::Stopped);
        }
        let mainloop = Mainloop::new().ok_or(SERVER_ERROR)?;
        let mut context =
            Context::new(&mainloop, "Livecap").ok_or(SERVER_ERROR)?;
        context
            .connect(None, ContextFlags::NOAUTOSPAWN, None)
            .map_err(|_| SERVER_ERROR)?;
        let mut server = Self {
            context,
            mainloop,
            stop,
        };
        server.wait(deadline, SERVER_ERROR, |context| {
            context.get_state() == ContextState::Ready
        })?;
        Ok(server)
    }

    fn iterate(&mut self) -> Result<(), &'static str> {
        if matches!(self.mainloop.iterate(false), IterateResult::Success(_))
            && self.context.get_state().is_good()
        {
            Ok(())
        } else {
            Err(SERVER_ERROR)
        }
    }

    fn wait(
        &mut self,
        deadline: Instant,
        error: &'static str,
        ready: impl Fn(&Context) -> bool,
    ) -> CaptureResult<()> {
        while Instant::now() < deadline {
            if self.stop.load(Ordering::Acquire) {
                return Err(CaptureError::Stopped);
            }
            self.iterate()?;
            if ready(&self.context) {
                return Ok(());
            }
            thread::sleep(POLL_INTERVAL);
        }
        Err(error.into())
    }

    fn devices(
        &mut self,
        include_microphone: bool,
        deadline: Instant,
    ) -> CaptureResult<Devices> {
        let monitor = Rc::new(Cell::new(None));
        let name = monitor.clone();
        let sink = self.context.introspect().get_sink_info_by_name(
            "@DEFAULT_SINK@",
            move |result| {
                if let ListResult::Item(info) = result {
                    name.set(
                        info.monitor_source_name.as_deref().map(str::to_owned),
                    );
                }
            },
        );
        self.wait(deadline, SYSTEM_ERROR, |_| {
            sink.get_state() != OperationState::Running
        })?;

        let monitor = monitor.take().ok_or(SYSTEM_ERROR)?;
        let microphone = if include_microphone {
            let microphone = Rc::new(Cell::new(None));
            let name = microphone.clone();
            let source = self.context.introspect().get_source_info_by_name(
                "@DEFAULT_SOURCE@",
                move |result| {
                    if let ListResult::Item(info) = result
                        && info.monitor_of_sink.is_none()
                    {
                        name.set(info.name.as_deref().map(str::to_owned));
                    }
                },
            );
            self.wait(deadline, MIC_ERROR, |_| {
                source.get_state() != OperationState::Running
            })?;
            Some(microphone.take().ok_or(MIC_ERROR)?)
        } else {
            None
        };
        Ok(Devices {
            monitor,
            microphone,
        })
    }

    fn open_inputs(
        &mut self,
        devices: &Devices,
        sample_rate: u32,
        deadline: Instant,
    ) -> CaptureResult<Inputs> {
        let system = self.open_stream(
            &devices.monitor,
            "System playback",
            sample_rate,
            SYSTEM_ERROR,
        )?;
        let microphone = devices
            .microphone
            .as_deref()
            .map(|device| {
                self.open_stream(
                    device,
                    "Meeting microphone",
                    sample_rate,
                    MIC_ERROR,
                )
            })
            .transpose()?;
        self.wait_for_stream(&system, deadline, SYSTEM_ERROR)?;
        if let Some(microphone) = &microphone {
            self.wait_for_stream(microphone, deadline, MIC_ERROR)?;
        }
        Ok(Inputs { system, microphone })
    }

    fn open_stream(
        &mut self,
        device: &str,
        name: &str,
        sample_rate: u32,
        error: &'static str,
    ) -> Result<Stream, &'static str> {
        let spec = Spec {
            format: Format::S16le,
            channels: 1,
            rate: sample_rate,
        };
        let buffer = BufferAttr {
            maxlength: buffer_bytes(sample_rate),
            fragsize: sample_rate / 50 * 2,
            tlength: u32::MAX,
            prebuf: u32::MAX,
            minreq: u32::MAX,
        };
        let mut stream =
            Stream::new(&mut self.context, name, &spec, None).ok_or(error)?;
        stream
            .connect_record(
                Some(device),
                Some(&buffer),
                StreamFlags::DONT_MOVE | StreamFlags::ADJUST_LATENCY,
            )
            .map_err(|_| error)?;
        Ok(stream)
    }

    fn wait_for_stream(
        &mut self,
        stream: &Stream,
        deadline: Instant,
        error: &'static str,
    ) -> CaptureResult<()> {
        self.wait(deadline, error, |_| {
            stream.get_state() != StreamState::Creating
        })?;
        if stream.get_state() != StreamState::Ready {
            return Err(error.into());
        }
        Ok(())
    }
}

impl Drop for AudioServer<'_> {
    fn drop(&mut self) {
        self.context.disconnect();
    }
}

#[derive(PartialEq)]
struct Devices {
    monitor: String,
    microphone: Option<String>,
}

struct Inputs {
    system: Stream,
    microphone: Option<Stream>,
}

impl Inputs {
    fn disconnected(&self) -> bool {
        self.system.get_state() != StreamState::Ready
            || self
                .microphone
                .as_ref()
                .is_some_and(|mic| mic.get_state() != StreamState::Ready)
    }

    fn read(
        &mut self,
        mixer: &mut Mixer,
        sample_rate: u32,
    ) -> Result<(), &'static str> {
        read_stream(
            &mut self.system,
            mixer,
            Source::System,
            sample_rate,
            SYSTEM_ERROR,
        )?;
        if let Some(microphone) = &mut self.microphone {
            read_stream(
                microphone,
                mixer,
                Source::Microphone,
                sample_rate,
                MIC_ERROR,
            )?;
        }
        Ok(())
    }
}

fn buffer_bytes(sample_rate: u32) -> u32 {
    sample_rate / 4 * 2
}

fn read_stream(
    stream: &mut Stream,
    mixer: &mut Mixer,
    source: Source,
    sample_rate: u32,
    error: &'static str,
) -> Result<(), &'static str> {
    if stream.get_state() != StreamState::Ready {
        return Err(error);
    }
    loop {
        match stream.peek().map_err(|_| error)? {
            PeekResult::Empty => return Ok(()),
            PeekResult::Data(pcm) => mixer.push(source, pcm)?,
            PeekResult::Hole(bytes) => {
                if !bytes.is_multiple_of(2) {
                    return Err(FORMAT_ERROR);
                }
                let bytes = bytes.min(buffer_bytes(sample_rate) as usize);
                mixer.push(source, &vec![0; bytes])?;
            }
        }
        stream.discard().map_err(|_| error)?;
    }
}

pub fn request_access(include_microphone: bool) -> Result<(), &'static str> {
    let stop = AtomicBool::new(false);
    let deadline = Instant::now() + OPEN_TIMEOUT;
    AudioServer::connect(&stop, deadline)
        .and_then(|mut server| server.devices(include_microphone, deadline))
        .map(|_| ())
        .map_err(|error| match error {
            CaptureError::Stopped => SERVER_ERROR,
            CaptureError::Audio(message) => message,
        })
}

pub fn capture(
    sample_rate: u32,
    include_microphone: bool,
    stop: Arc<AtomicBool>,
    ready: oneshot::Sender<()>,
    audio: Arc<AudioFeed>,
    on_packet: impl FnMut(&[u8], Option<u64>) -> Result<bool, &'static str>,
) -> Result<(), &'static str> {
    let result = (|| {
        let deadline = Instant::now() + OPEN_TIMEOUT;
        let mut server = AudioServer::connect(&stop, deadline)?;
        let devices = server.devices(include_microphone, deadline)?;
        capture_inputs(
            &mut server,
            devices,
            sample_rate,
            deadline,
            ready,
            &audio,
            on_packet,
        )
    })();
    match result {
        Ok(()) | Err(CaptureError::Stopped) => Ok(()),
        Err(CaptureError::Audio(message)) => Err(message),
    }
}

fn capture_inputs(
    server: &mut AudioServer<'_>,
    mut devices: Devices,
    sample_rate: u32,
    deadline: Instant,
    ready: oneshot::Sender<()>,
    audio: &AudioFeed,
    mut on_packet: impl FnMut(&[u8], Option<u64>) -> Result<bool, &'static str>,
) -> CaptureResult<()> {
    let mut mixer = Mixer::new(sample_rate);
    let (paused, generation) = audio.capture_state()?;
    mixer.synchronize(generation);
    let mut inputs = if paused {
        None
    } else {
        Some(server.open_inputs(&devices, sample_rate, deadline)?)
    };
    if server.stop.load(Ordering::Acquire) || ready.send(()).is_err() {
        return Ok(());
    }

    let include_microphone = devices.microphone.is_some();
    let mut refresh = Instant::now() + Duration::from_secs(1);
    let mut next_frame = Instant::now() + FRAME_INTERVAL;
    while !server.stop.load(Ordering::Acquire) {
        server.iterate()?;
        let (paused, generation) = audio.capture_state()?;
        let boundary = generation != mixer.generation();
        let mut changed = inputs.as_ref().is_some_and(Inputs::disconnected);
        if !paused && (boundary || changed || Instant::now() >= refresh) {
            let current = server
                .devices(include_microphone, Instant::now() + OPEN_TIMEOUT)?;
            refresh = Instant::now() + Duration::from_secs(1);
            changed |= current != devices;
            devices = current;
        }
        if boundary || changed {
            // Close on every pause boundary, even if pause and resume happened
            // between polls. Reopening starts with empty native and mixer queues.
            drop(inputs.take());
            mixer = Mixer::new(sample_rate);
            mixer.synchronize(generation);
            if !paused {
                inputs = Some(server.open_inputs(
                    &devices,
                    sample_rate,
                    Instant::now() + OPEN_TIMEOUT,
                )?);
            }
            next_frame = Instant::now() + FRAME_INTERVAL;
        }
        if let Some(inputs) = &mut inputs {
            inputs.read(&mut mixer, sample_rate)?;
            let now = Instant::now();
            if now >= next_frame {
                if server.stop.load(Ordering::Acquire)
                    || !on_packet(&mixer.render(), Some(generation))?
                {
                    break;
                }
                next_frame += FRAME_INTERVAL;
                if next_frame <= now {
                    next_frame = now + FRAME_INTERVAL;
                }
            }
        }
        thread::sleep(POLL_INTERVAL);
    }
    Ok(())
}

#[cfg(test)]
#[path = "linux_tests.rs"]
mod tests;
