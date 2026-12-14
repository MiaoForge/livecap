use crate::{
    audio,
    audio_feed::{AudioFeed, Packet},
    credentials::Credentials,
    knowledge::{Generation, KnowledgeCache, merge_asr_terms},
    knowledge_generate,
    live_summary::LiveSummary,
    luna, openai,
    records::{
        AudioArtifact, NewRecord, RecordInsights, Recorder,
        RecordingsDirectory, SessionMode, WavWriter,
    },
    soniox,
    storage::{Settings, Storage},
    terms::SessionTerms,
    transcript::{Provider, StreamEvent},
    usage::Meter,
};
use serde::Serialize;
use std::{
    sync::{
        Arc, Mutex, Weak,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    sync::{mpsc, oneshot},
    time::timeout,
};
use tokio_tungstenite::tungstenite::http::HeaderValue;

const CAPTURE_READY_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Default)]
pub struct Sessions(Mutex<Slot>);

#[derive(Default)]
struct Slot {
    active: Option<Active>,
    terms: Option<Arc<SessionTerms>>,
    closing: bool,
    followups: usize,
}

impl Slot {
    fn finish(&mut self, followup: bool) {
        let Some(active) = self.active.take() else {
            return;
        };
        if active.mode == SessionMode::Subtitle {
            self.terms = None;
        }
        self.followups += usize::from(followup);
    }

    fn should_close(&self) -> bool {
        self.closing && self.active.is_none() && self.followups == 0
    }

    fn request_close(&mut self) -> bool {
        // A second close can skip analysis, never local recording finalization.
        if self.active.is_none() && (self.closing || self.followups == 0) {
            return false;
        }
        self.closing = true;
        true
    }
}

struct Active {
    stop: Option<oneshot::Sender<()>>,
    capture_stop: Arc<AtomicBool>,
    mode: SessionMode,
    listening: bool,
    audio: Weak<AudioFeed>,
}

impl Active {
    fn set_paused(&self, paused: bool) -> Result<(), &'static str> {
        if self.mode != SessionMode::Meeting
            || !self.listening
            || self.stop.is_none()
        {
            return Err("只能暂停或继续正在录制的会议。");
        }
        self.audio
            .upgrade()
            .ok_or("音频采集已停止。")?
            .set_paused(paused)
    }
}

struct RunConfig {
    mode: SessionMode,
    settings: Settings,
    terms: Arc<SessionTerms>,
    asr_terms: Vec<String>,
    knowledge: Option<KnowledgeCache>,
    audio: Arc<AudioFeed>,
    packets: mpsc::Receiver<Packet>,
}

struct Archive {
    recorder: Option<Arc<Recorder>>,
    meter: Meter,
    audio: Option<AudioArtifact>,
    summary: Option<LiveSummary>,
}

impl Archive {
    fn observe(&self, event: &StreamEvent) {
        if let Some(summary) = &self.summary {
            summary.observe(event);
        }
        if let Some(recorder) = &self.recorder {
            recorder.observe(event);
        }
    }
}

#[derive(Clone, Serialize)]
struct Status {
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

fn status(app: &AppHandle, state: &'static str, message: Option<String>) {
    let _ = app.emit("session-status", Status { state, message });
}

pub fn authorization(key: &str) -> Result<HeaderValue, String> {
    const INVALID: &str = "API Key 格式无效。";
    if key.is_empty()
        || key.len() > 1024
        || key.bytes().any(|b| !b.is_ascii_graphic())
    {
        return Err(INVALID.into());
    }
    let mut value =
        HeaderValue::from_str(&format!("Bearer {key}")).map_err(|_| INVALID)?;
    value.set_sensitive(true);
    Ok(value)
}

pub fn openai_authorization(app: &AppHandle) -> Result<HeaderValue, String> {
    let key = app
        .state::<Credentials>()
        .get(Provider::Openai)?
        .ok_or("请先保存 OpenAI API Key。")?;
    authorization(&key)
}

async fn learn_from_meeting(
    app: &AppHandle,
    auth: HeaderValue,
    transcript: String,
) -> Result<usize, String> {
    let storage = app.state::<Storage>();
    let settings = storage.load_settings()?;
    if !settings.auto_analyze_meeting || !settings.auto_learn_meeting_terms {
        return Ok(0);
    }
    let generation = app.state::<Generation>();
    let mut ticket = generation.begin()?;
    let cache = storage.load_knowledge()?;
    let known = cache
        .iter()
        .flat_map(|cache| &cache.entries)
        .flat_map(|entry| std::iter::once(&entry.term).chain(&entry.aliases))
        .take(1_000)
        .cloned()
        .collect();
    let _ = app.emit("knowledge-learning", "正在自动查证本次会议的新术语…");
    let incoming = ticket
        .wait(async {
            timeout(
                std::time::Duration::from_secs(300),
                knowledge_generate::learn_meeting_terms(
                    settings.knowledge_model,
                    auth,
                    transcript,
                    known,
                ),
            )
            .await
            .map_err(|_| "会后术语补充超时，已发出的请求可能计费。")?
        })
        .await?;
    let count = ticket.commit(|| storage.append_meeting_knowledge(incoming))?;
    if count > 0 {
        let _ = app.emit("knowledge-updated", ());
    }
    let _ = app.emit("usage-updated", ());
    Ok(count)
}

impl Sessions {
    pub fn start(
        &self,
        app: AppHandle,
        settings: Settings,
        key: &str,
        session_id: String,
        knowledge: Option<KnowledgeCache>,
        meeting_topic: Option<&str>,
    ) -> Result<(), String> {
        let mode = if meeting_topic.is_some() {
            SessionMode::Meeting
        } else {
            SessionMode::Subtitle
        };
        let auth = authorization(key)?;
        let learn_auth = (mode == SessionMode::Meeting
            && settings.provider == Provider::Openai
            && settings.target_language.supports_knowledge()
            && settings.auto_analyze_meeting
            && settings.auto_learn_meeting_terms)
            .then(|| auth.clone());
        let mut slot = self.0.lock().map_err(|_| "无法读取转写状态。")?;
        if slot.active.is_some() || slot.closing {
            return Err("当前已有转写会话。".into());
        }
        let created_at = app.state::<Storage>().record_timestamp()?;
        let recorder = if mode == SessionMode::Meeting {
            let rate = match settings.provider {
                Provider::Openai => openai::SAMPLE_RATE,
                Provider::Soniox => soniox::SAMPLE_RATE,
            };
            let journal = app.state::<Storage>().begin_meeting(
                &app.state::<RecordingsDirectory>().0,
                &created_at,
                settings.provider,
                settings.target_language,
                rate,
            )?;
            let window = app.clone();
            Some(Arc::new(Recorder::new(journal, move || {
                let _ = window.emit(
                    "translation-warning",
                    "会议恢复日志写入失败，请检查磁盘空间并尽快保存会议。",
                );
            })))
        } else {
            None
        };
        let (stop, stopped) = oneshot::channel();
        let capture_stop = Arc::new(AtomicBool::new(false));
        // Up to 30 seconds of 20 ms mixer frames during reconnection.
        let (sender, packets) = mpsc::channel(1500);
        let audio = Arc::new(AudioFeed::new(sender));
        slot.active = Some(Active {
            stop: Some(stop),
            capture_stop: capture_stop.clone(),
            mode,
            listening: false,
            audio: Arc::downgrade(&audio),
        });
        let terms_app = app.clone();
        let asr_terms = merge_asr_terms(
            &settings.terms,
            knowledge.as_ref(),
            meeting_topic.unwrap_or_default(),
        );
        let terms = Arc::new(SessionTerms::new(
            session_id,
            &asr_terms,
            move |snapshot| {
                let _ = terms_app.emit("session-terms", snapshot);
            },
        ));
        slot.terms = Some(terms.clone());
        terms.publish_initial();
        status(&app, "connecting", None);
        tauri::async_runtime::spawn(async move {
            let provider = settings.provider;
            let target_language = settings.target_language;
            let include_notes = settings.auto_generate_meeting_notes;
            let live_summary_enabled =
                mode == SessionMode::Meeting && settings.live_meeting_summary;
            let openai_auth = if mode == SessionMode::Meeting
                && (live_summary_enabled || settings.auto_analyze_meeting)
            {
                if provider == Provider::Openai {
                    Some(auth.clone())
                } else {
                    openai_authorization(&app).ok()
                }
            } else {
                None
            };
            let can_summarize =
                settings.auto_analyze_meeting && openai_auth.is_some();
            let mut archive = Archive {
                recorder,
                meter: Meter::new(app.clone(), provider, &terms.session_id),
                audio: None,
                summary: None,
            };
            let summary_task = if live_summary_enabled {
                let summary_app = app.clone();
                let summary =
                    LiveSummary::new(&terms.session_id, move |view| {
                        let _ = summary_app.emit("session-summary", view);
                    });
                archive.summary = Some(summary.clone());
                openai_auth
                    .map(|analysis_auth| {
                        let stopped = capture_stop.clone();
                        let meter = archive.meter.clone();
                        tauri::async_runtime::spawn(async move {
                            summary
                                .run(
                                    settings.analysis_model.target(),
                                    analysis_auth,
                                    target_language,
                                    stopped,
                                    move |tokens| meter.record_analysis(tokens),
                                )
                                .await;
                        })
                    })
                    .or_else(|| {
                        if let Some(summary) = &archive.summary {
                            summary.unavailable(
                                "连接 OpenAI 后可生成会中摘要。当前会议仍会正常转写和保存。",
                            );
                        }
                        None
                    })
            } else {
                None
            };
            let config = RunConfig {
                mode,
                settings,
                terms,
                asr_terms,
                knowledge,
                audio,
                packets,
            };
            let mut result = run(
                &app,
                config,
                auth,
                stopped,
                capture_stop.clone(),
                &mut archive,
            )
            .await;
            capture_stop.store(true, Ordering::Release);
            if let Some(task) = summary_task {
                status(&app, "stopping", None);
                if task.await.is_err() {
                    archive.meter.record_analysis(None);
                }
            }
            archive.meter.finish(result.is_err());
            let usage = archive.meter.snapshot();
            let (summarize_id, learned_from) = finalize_archive(
                &app,
                archive,
                provider,
                target_language,
                created_at,
                usage,
                can_summarize,
                learn_auth.is_some(),
                &mut result,
            );
            let sessions = app.state::<Sessions>();
            let followup = summarize_id.is_some()
                || (learn_auth.is_some() && learned_from.is_some());
            if let Ok(mut slot) = sessions.0.lock() {
                slot.finish(followup);
                if slot.closing && slot.followups > 0 {
                    notify_closing(&app);
                }
                match result {
                    Ok(()) => status(&app, "idle", None),
                    Err(message) => status(&app, "error", Some(message)),
                }
            }
            if let Some(id) = summarize_id {
                let _ = crate::commands::records::summarize_record(
                    &app,
                    &app.state::<Storage>(),
                    id,
                    include_notes,
                )
                .await;
            }
            if let (Some(auth), Some(transcript)) = (learn_auth, learned_from) {
                let outcome = learn_from_meeting(&app, auth, transcript).await;
                let message = match outcome {
                    Ok(0) => "本次会议没有新增可核实的术语。".into(),
                    Ok(count) => format!("已从本次会议补充 {count} 条术语。"),
                    Err(error) => format!("会后术语补充未完成。{error}"),
                };
                let _ = app.emit("knowledge-learning", message);
            }
            let close = sessions.0.lock().is_ok_and(|mut slot| {
                if followup {
                    slot.followups -= 1;
                }
                slot.should_close()
            });
            if close && let Some(window) = app.get_webview_window("main") {
                let _ = window.destroy();
            }
        });
        Ok(())
    }

    pub fn set_paused(
        &self,
        app: &AppHandle,
        paused: bool,
    ) -> Result<(), String> {
        let slot = self.0.lock().map_err(|_| "无法读取转写状态。")?;
        let active = slot.active.as_ref().ok_or("当前没有会议。")?;
        active.set_paused(paused)?;
        status(app, if paused { "paused" } else { "listening" }, None);
        Ok(())
    }

    pub fn stop(&self, app: &AppHandle) {
        if let Ok(mut slot) = self.0.lock() {
            if let Some(active) = slot.active.as_mut() {
                request_stop(app, active);
            } else {
                status(app, "idle", None);
            }
        }
    }

    pub fn close_when_stopped(&self, app: &AppHandle) -> bool {
        let Ok(mut slot) = self.0.lock() else {
            return false;
        };
        if !slot.request_close() {
            return false;
        }
        if let Some(active) = slot.active.as_mut() {
            request_stop(app, active);
        } else {
            notify_closing(app);
        }
        true
    }

    pub fn dismiss_term(
        &self,
        session_id: &str,
        term: &str,
    ) -> Result<(), String> {
        let slot = self.0.lock().map_err(|_| "无法读取转写状态。")?;
        let terms = slot
            .terms
            .as_ref()
            .filter(|terms| terms.session_id == session_id)
            .ok_or("该会话的术语已失效。")?;
        terms.dismiss(term)
    }
}

// Keep the existing term-research budget while sampling the closing remarks.
fn term_sample(text: String) -> String {
    const LIMIT: usize = 28_000;
    const WIDTH: usize = 3_499;
    let len = text.chars().count();
    if len <= LIMIT {
        return text;
    }
    let mut chars = text.chars();
    let mut cursor = 0;
    let mut sample = String::new();
    for index in 0..8 {
        let start = (len - WIDTH) * index / 7;
        sample.extend(chars.by_ref().skip(start - cursor).take(WIDTH));
        sample.push('\n');
        cursor = start + WIDTH;
    }
    sample
}

#[allow(clippy::too_many_arguments)]
fn finalize_archive(
    app: &AppHandle,
    archive: Archive,
    provider: Provider,
    target_language: crate::language::Language,
    created_at: String,
    usage: Option<crate::usage::Snapshot>,
    can_summarize: bool,
    collect_transcript: bool,
    result: &mut Result<(), String>,
) -> (Option<i64>, Option<String>) {
    if let Some(recorder) = archive.recorder {
        let journal = &recorder.journal;
        let (events, translation_error) = recorder.take();
        // Keep the journal if finalizing a nonempty WAV failed.
        if archive.audio.is_none() && result.is_err() {
            let path = app
                .state::<RecordingsDirectory>()
                .0
                .join(format!("{}.wav", journal.id));
            if path.exists() {
                return (None, None);
            }
        }
        if archive.audio.is_none() && events.is_empty() {
            if let Err(error) = app.state::<Storage>().discard_empty(journal) {
                *result = Err(error);
            }
            return (None, None);
        }
        let transcript = collect_transcript
            .then(|| {
                let text: String = events
                    .iter()
                    .flat_map(|frame| &frame.tokens)
                    .filter(|token| token.is_final_original())
                    .flat_map(|token| {
                        token.text.chars().chain(std::iter::once(' '))
                    })
                    .collect();
                (!text.trim().is_empty()).then(|| term_sample(text))
            })
            .flatten();
        let has_text =
            events.iter().flat_map(|event| &event.tokens).any(|token| {
                token.is_final_original() && !token.text.trim().is_empty()
            });
        let record = NewRecord {
            provider,
            target_language,
            created_at,
            audio: archive.audio,
            usage,
            error: result.as_ref().err().cloned().or(translation_error),
            events,
        };
        match app
            .state::<Storage>()
            .archive_record(record, Some(journal.id))
        {
            Ok(id) => {
                journal.remove();
                if let Some(content) =
                    archive.summary.as_ref().and_then(LiveSummary::content)
                {
                    let cutoff = content
                        .covered_through_ms
                        .map(|ms| {
                            format!(
                                "（整理至 {:02}:{:02}）",
                                ms / 60_000,
                                ms / 1000 % 60
                            )
                        })
                        .unwrap_or_default();
                    let warning = if content.truncated {
                        "部分发言未纳入这版摘要。"
                    } else {
                        ""
                    };
                    let summary = RecordInsights {
                        source_times: content.source_times,
                        title: content.title,
                        notes: Some(format!(
                            "{}\n\n> 会中自动摘要{}，可能尚未包含最后的发言。{}",
                            content.notes, cutoff, warning
                        )),
                        timeline: content.timeline,
                        diagram: content.diagram,
                    };
                    if let Err(error) = app
                        .state::<Storage>()
                        .save_live_record_summary(id, &summary, target_language)
                    {
                        *result = Err(error);
                    }
                }
                let _ = app
                    .emit("records-updated", serde_json::json!({ "id": id }));
                let _ = app.emit("usage-updated", ());
                let summarize_id = (can_summarize && has_text).then_some(id);
                return (summarize_id, transcript);
            }
            Err(error) => *result = Err(error),
        }
    } else if let Some(usage) = usage {
        match app
            .state::<Storage>()
            .save_subtitle_usage(&created_at, usage)
        {
            Ok(()) => {
                let _ = app.emit("usage-updated", ());
            }
            Err(error) => *result = Err(error),
        }
    }
    (None, None)
}

fn notify_closing(app: &AppHandle) {
    let _ = app.emit("meeting-close-pending", ());
}

fn request_stop(app: &AppHandle, active: &mut Active) {
    status(app, "stopping", None);
    if let Some(stop) = active.stop.take() {
        let _ = stop.send(());
        active.capture_stop.store(true, Ordering::Release);
    }
}

struct StopCapture(Arc<AtomicBool>);

impl Drop for StopCapture {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Release);
    }
}

fn shift_times(event: &mut StreamEvent, offset: u64) {
    if let StreamEvent::Transcript(frame) = event {
        for token in &mut frame.tokens {
            for time in [&mut token.start_ms, &mut token.end_ms]
                .into_iter()
                .flatten()
            {
                *time = time.saturating_add(offset);
            }
        }
    }
}

fn warn_retry(app: &AppHandle, archive: &Archive, attempt: u32) {
    if let Some(recorder) = &archive.recorder {
        recorder.mark_partial("会话曾断线，部分字幕可能缺失。");
    }
    let _ = app.emit(
        "session-warning",
        format!("网络中断，正在重连（{attempt}/3）。未确认的字幕可能缺失。"),
    );
}

fn can_retry<T>(
    result: &Result<T, String>,
    stopped: &oneshot::Receiver<()>,
    retries: u32,
) -> bool {
    retries < 3
        && !stopped.is_terminated()
        && result.as_ref().is_err_and(|error| {
            openai::retryable(error) || soniox::retryable(error)
        })
}

async fn reconnect<T>(
    stopped: &mut oneshot::Receiver<()>,
    retries: &mut u32,
    warn: impl Fn(u32),
    mut open: impl AsyncFnMut(
        &mut oneshot::Receiver<()>,
    ) -> Result<Option<T>, String>,
) -> Result<Option<T>, String> {
    loop {
        *retries += 1;
        warn(*retries);
        tokio::select! {
            biased;
            _ = &mut *stopped => return Ok(None),
            _ = tokio::time::sleep(Duration::from_millis(
                250 << (*retries - 1))) => {}
        }
        let result = open(stopped).await;
        if !can_retry(&result, stopped, *retries) {
            return result;
        }
    }
}

async fn run(
    app: &AppHandle,
    config: RunConfig,
    auth: HeaderValue,
    mut stopped: oneshot::Receiver<()>,
    capture_stop: Arc<AtomicBool>,
    archive: &mut Archive,
) -> Result<(), String> {
    let RunConfig {
        mode,
        mut settings,
        terms,
        asr_terms,
        knowledge,
        audio,
        mut packets,
    } = config;
    let session_id = terms.session_id.clone();
    let target_language = settings.target_language;
    let include_microphone = settings.captures_microphone(mode);
    // Both variants own a single similarly sized WebSocket.
    #[allow(clippy::large_enum_variant)]
    enum Connection {
        Soniox(soniox::Connection),
        Openai(openai::Connection, luna::Worker),
    }
    let (mut connection, sample_rate) = match settings.provider {
        Provider::Soniox => {
            settings.terms.clone_from(&asr_terms);
            let Some(socket) = soniox::Connection::open(
                soniox::ENDPOINT,
                &settings,
                auth.clone(),
                session_id.clone(),
                &mut stopped,
            )
            .await?
            else {
                return Ok(());
            };
            (Connection::Soniox(socket), soniox::SAMPLE_RATE)
        }
        Provider::Openai => {
            let Some(socket) = openai::Connection::open(
                openai::ENDPOINT,
                &asr_terms,
                auth.clone(),
                session_id.clone(),
                &mut stopped,
            )
            .await?
            else {
                return Ok(());
            };
            let worker_app = app.clone();
            let worker_meter = archive.meter.clone();
            let worker_recorder = archive.recorder.clone();
            let translator = luna::Worker::start(
                settings.translation_model.target(),
                auth.clone(),
                settings.terms.clone(),
                terms,
                knowledge,
                target_language,
                move |event| {
                    worker_meter.record(&event);
                    if let Some(recorder) = &worker_recorder {
                        recorder.observe(&event);
                    }
                    emit(&worker_app, &event);
                },
            )?;
            (Connection::Openai(socket, translator), openai::SAMPLE_RATE)
        }
    };
    let capture_guard = StopCapture(capture_stop.clone());
    let (ready, ready_rx) = oneshot::channel();
    let recording = archive
        .recorder
        .as_ref()
        .map(|r| (app.state::<RecordingsDirectory>().0.clone(), r.journal.id));
    let warnings = app.clone();
    let capture = tauri::async_runtime::spawn_blocking(move || {
        let mut writer = recording
            .map(|(directory, id)| {
                WavWriter::start(&directory, sample_rate, id)
            })
            .transpose()?;
        let mut check_space = std::time::Instant::now();
        let mut threshold = 30;
        let outcome = audio::capture(
            sample_rate,
            include_microphone,
            capture_stop,
            ready,
            audio.clone(),
            |packet, generation| {
                audio.forward(packet, generation, |packet| {
                    if let Some(writer) = writer.as_mut() {
                        if std::time::Instant::now() >= check_space {
                            check_space = std::time::Instant::now()
                                + Duration::from_secs(15);
                            if let Some(left) = writer.remaining_minutes()
                                && left <= threshold {
                                let _ = warnings.emit("session-warning",
                                    format!("磁盘空间或 WAV 容量仅够再录约 {left} 分钟，请及时保存会议。"));
                                threshold = if left > 5 { 5 } else { 0 };
                            }
                        }
                        writer.append(packet)?;
                    }
                    Ok(())
                })
            },
        );
        let artifact = writer.map(WavWriter::finish).transpose()?.flatten();
        Ok::<_, &'static str>((artifact, outcome))
    });

    let ready = tokio::select! {
        biased;
        _ = &mut stopped => Ok(false),
        result = timeout(CAPTURE_READY_TIMEOUT, ready_rx) => {
            match result {
                Ok(Ok(())) => mark_listening(app).map(|()| true),
                Ok(Err(_)) => Err("无法启动系统音频采集。".into()),
                Err(_) => Err("启动系统音频采集超时。".into()),
            }
        }
    };
    let shortcuts = matches!(ready, Ok(true))
        .then(|| crate::shortcuts::SessionShortcuts::register(app, mode));
    let result = match ready {
        Ok(listening) => match &mut connection {
            Connection::Soniox(socket) => {
                let settings = Arc::new(settings);
                let mut offset = 0;
                let mut retries = 0;
                loop {
                    let publish = |mut event: StreamEvent| {
                        shift_times(
                            &mut event,
                            offset * 1000 / u64::from(soniox::SAMPLE_RATE),
                        );
                        archive.meter.record(&event);
                        archive.observe(&event);
                        emit(app, &event);
                    };
                    if !listening {
                        break socket
                            .finish(&mut packets, false, publish)
                            .await;
                    }
                    let result = socket
                        .stream(&mut packets, &mut stopped, publish)
                        .await;
                    if !can_retry(&result, &stopped, retries) {
                        break result;
                    }
                    offset += socket.position;
                    match reconnect(
                        &mut stopped,
                        &mut retries,
                        |n| warn_retry(app, archive, n),
                        {
                            let settings = settings.clone();
                            let auth = auth.clone();
                            let session_id = session_id.clone();
                            async move |stop| {
                                soniox::Connection::open(
                                    soniox::ENDPOINT,
                                    &settings,
                                    auth.clone(),
                                    session_id.clone(),
                                    stop,
                                )
                                .await
                            }
                        },
                    )
                    .await
                    {
                        Ok(Some(next)) => *socket = next,
                        Ok(None) => break Ok(()),
                        Err(error) => break Err(error),
                    }
                }
            }
            Connection::Openai(socket, translator) => {
                let mut segments =
                    crate::transcript_segments::SentenceSegments::default();
                let publish = |event: StreamEvent| {
                    archive.meter.record(&event);
                    archive.observe(&event);
                    emit(app, &event);
                    if let Err(warning) = translator.submit(&event) {
                        let warning = StreamEvent::TranslationWarning(warning);
                        archive.observe(&warning);
                        emit(app, &warning);
                    }
                };
                let mut retries = 0;
                let result = loop {
                    let forward = |event| {
                        for event in segments.push(event) {
                            publish(event);
                        }
                    };
                    if !listening {
                        break socket.finish(&mut packets, forward).await;
                    }
                    let result = socket
                        .stream(&mut packets, &mut stopped, forward)
                        .await;
                    if !can_retry(&result, &stopped, retries) {
                        break result;
                    }
                    for event in segments.finish() {
                        publish(event);
                    }
                    match reconnect(
                        &mut stopped,
                        &mut retries,
                        |n| warn_retry(app, archive, n),
                        {
                            let asr_terms = asr_terms.clone();
                            let auth = auth.clone();
                            let session_id = session_id.clone();
                            async move |stop| {
                                openai::Connection::open(
                                    openai::ENDPOINT,
                                    &asr_terms,
                                    auth.clone(),
                                    session_id.clone(),
                                    stop,
                                )
                                .await
                            }
                        },
                    )
                    .await
                    {
                        Ok(Some(mut next)) => {
                            next.position = socket.position;
                            *socket = next;
                        }
                        Ok(None) => break Ok(()),
                        Err(error) => break Err(error),
                    }
                };
                for event in segments.finish() {
                    publish(event);
                }
                result
            }
        },
        Err(error) => Err(error),
    };
    drop(capture_guard);
    drop(shortcuts);
    // An OS-level audio call cannot be interrupted. Keep the session slot
    // occupied until the worker exits, with the provider connection already closed.
    match connection {
        Connection::Openai(socket, translator) => {
            drop(socket);
            if result.is_err() {
                status(app, "stopping", None);
            }
            if let Err(warning) = translator.finish().await {
                let warning = StreamEvent::TranslationWarning(warning);
                archive.observe(&warning);
                emit(app, &warning);
            }
        }
        Connection::Soniox(socket) => drop(socket),
    }
    let (artifact, capture_result) =
        capture.await.map_err(|_| "系统音频采集意外停止。")??;
    archive.audio = artifact;
    capture_result?;
    result
}

fn emit(app: &AppHandle, event: &StreamEvent) {
    match event {
        StreamEvent::Transcript(transcript) => {
            let _ = app.emit("transcript", transcript);
        }
        StreamEvent::AudioLevel(level) => {
            let _ = app.emit("audio-level", *level);
        }
        StreamEvent::TranslationWarning(warning) => {
            let _ = app.emit("translation-warning", warning);
        }
        StreamEvent::TranscriptBoundary
        | StreamEvent::AudioSent(_)
        | StreamEvent::TranslationStarted
        | StreamEvent::TranslationUsage(_) => {}
    }
}

fn mark_listening(app: &AppHandle) -> Result<(), String> {
    let sessions = app.state::<Sessions>();
    let mut slot = sessions.0.lock().map_err(|_| "无法读取转写状态。")?;
    if let Some(active) =
        slot.active.as_mut().filter(|active| active.stop.is_some())
    {
        active.listening = true;
        status(app, "listening", None);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn local_disconnect_preserves_pause_and_queued_audio() {
        timeout(Duration::from_secs(5), interrupted_stream())
            .await
            .expect("local reconnect timed out");
    }

    async fn interrupted_stream() {
        use futures_util::{SinkExt, StreamExt};
        use tokio_tungstenite::{accept_async, tungstenite::Message};
        let listener =
            tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("ws://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            for value in [1, 2] {
                let (tcp, _) = listener.accept().await.unwrap();
                let mut socket = accept_async(tcp).await.unwrap();
                assert!(socket.next().await.unwrap().unwrap().is_text());
                assert_eq!(
                    socket.next().await.unwrap().unwrap(),
                    Message::Binary(vec![value; 640].into())
                );
                if value == 2 {
                    let frame = serde_json::json!({
                        "finished":true,
                        "tokens":[{"text":"ok","is_final":true,"start_ms":0}]
                    });
                    socket
                        .send(Message::Text(frame.to_string().into()))
                        .await
                        .unwrap();
                }
            }
        });
        let (_stop, mut stopped) = oneshot::channel();
        let (tx, mut packets) = mpsc::channel(6);
        let feed = AudioFeed::new(tx);
        let open = async |stop: &mut oneshot::Receiver<()>| {
            soniox::Connection::open(
                &endpoint,
                &Settings::default(),
                authorization("local-test").unwrap(),
                "s".into(),
                stop,
            )
            .await
        };
        let mut first = open(&mut stopped).await.unwrap().unwrap();
        feed.forward(&[1; 640], None, |_| Ok(())).unwrap();
        let result = first.stream(&mut packets, &mut stopped, |_| {}).await;
        assert!(can_retry(&result, &stopped, 0));
        feed.set_paused(true).unwrap();
        feed.forward(&[9; 640], None, |_| panic!("paused")).unwrap();
        feed.set_paused(false).unwrap();
        feed.forward(&[2; 640], None, |_| Ok(())).unwrap();
        let mut next = reconnect(&mut stopped, &mut 0, |_| {}, open)
            .await
            .unwrap()
            .unwrap();
        let mut timestamp = None;
        next.stream(&mut packets, &mut stopped, |mut event| {
            shift_times(
                &mut event,
                first.position * 1000 / u64::from(soniox::SAMPLE_RATE),
            );
            if let StreamEvent::Transcript(frame) = event {
                timestamp = frame.tokens[0].start_ms;
            }
        })
        .await
        .unwrap();
        server.await.unwrap();
        assert_eq!(timestamp, Some(20));
    }

    #[tokio::test]
    async fn transient_open_failure_can_recover() {
        let (_tx, mut rx) = oneshot::channel();
        let mut attempts = 0;
        let mut calls = 0;
        let result = reconnect(
            &mut rx,
            &mut attempts,
            |_| {},
            async |_| {
                calls += 1;
                if calls == 1 {
                    Err("连接 Soniox 超时。".into())
                } else {
                    Ok(Some(42))
                }
            },
        )
        .await;
        assert_eq!(result, Ok(Some(42)));
        assert_eq!(attempts, 2);
    }

    #[test]
    fn reconnect_offsets_both_lanes_and_preserves_missing_times() {
        let mut event = StreamEvent::Transcript(
            serde_json::from_value(serde_json::json!({
                "session_id":"meeting","finished":false,"tokens":[
                    {"text":"Hi","is_final":true,
                     "translation_status":"original","start_ms":0,"end_ms":40},
                    {"text":"你好","is_final":true,"start_ms":10,
                     "translation_status":"translation"}
                ]
            }))
            .unwrap(),
        );
        shift_times(&mut event, 4200);
        let StreamEvent::Transcript(frame) = event else {
            unreachable!()
        };
        assert_eq!(frame.tokens[0].start_ms, Some(4200));
        assert_eq!(frame.tokens[0].end_ms, Some(4240));
        assert_eq!(frame.tokens[1].start_ms, Some(4210));
        assert_eq!(frame.tokens[1].end_ms, None);
    }

    #[tokio::test]
    async fn retry_is_bounded_and_stop_cancels_backoff() {
        let (tx, mut rx) = oneshot::channel();
        let error: Result<(), String> = Err("连接 Soniox 超时。".into());
        assert!(can_retry(&error, &rx, 0));
        assert!(!can_retry(&error, &rx, 3));
        assert!(!can_retry::<()>(&Err("认证失败".into()), &rx, 0));
        tx.send(()).unwrap();
        let result = reconnect::<()>(
            &mut rx,
            &mut 0,
            |_| {},
            async |_| panic!("must not open after stop"),
        )
        .await;
        assert_eq!(result, Ok(None));
        assert!(!can_retry(&error, &rx, 1));
    }

    #[test]
    fn term_sampling_includes_opening_and_closing_within_budget() {
        let sample = term_sample(format!("start{}end", "例".repeat(40_000)));
        assert!(sample.starts_with("start"));
        assert!(sample.trim_end().ends_with("end"));
        assert!(sample.chars().count() <= 28_000);
    }

    #[test]
    fn stopping_subtitles_drops_temporary_terms_even_on_close() {
        let mut slot = Slot {
            active: Some(Active {
                stop: None,
                capture_stop: Arc::new(AtomicBool::new(true)),
                mode: SessionMode::Subtitle,
                listening: false,
                audio: Weak::new(),
            }),
            terms: Some(Arc::new(SessionTerms::new("one".into(), &[], |_| {}))),
            closing: true,
            followups: 0,
        };
        let terms = Arc::downgrade(slot.terms.as_ref().unwrap());
        assert!(slot.request_close());
        slot.finish(false);
        assert!(slot.should_close());
        assert!(terms.upgrade().is_none());
        assert!(slot.active.is_none());
    }

    #[test]
    fn close_waits_for_all_meetings_but_allows_skipping_analysis() {
        let mut slot = Slot {
            followups: 2,
            ..Slot::default()
        };
        assert!(slot.request_close());
        assert!(!slot.should_close());
        slot.followups -= 1;
        assert!(!slot.should_close());
        assert!(!slot.request_close());
        slot.followups -= 1;
        assert!(slot.should_close());
        assert!(!Slot::default().request_close());
    }

    #[test]
    fn pause_requires_a_listening_meeting_and_cannot_resume_after_stop() {
        let (sender, mut packets) = mpsc::channel(4);
        let feed = Arc::new(AudioFeed::new(sender));
        let (stop, _stopped) = oneshot::channel();
        let mut active = Active {
            stop: Some(stop),
            capture_stop: Arc::new(AtomicBool::new(false)),
            mode: SessionMode::Meeting,
            listening: false,
            audio: Arc::downgrade(&feed),
        };
        assert!(active.set_paused(true).is_err());
        active.listening = true;
        active.mode = SessionMode::Subtitle;
        assert!(active.set_paused(true).is_err());
        active.mode = SessionMode::Meeting;
        active.set_paused(true).unwrap();
        assert_eq!(packets.try_recv().unwrap(), Packet::Paused);
        active.set_paused(false).unwrap();
        assert_eq!(packets.try_recv().unwrap(), Packet::Resumed);
        active.stop.take();
        assert!(active.set_paused(false).is_err());
    }
}
