import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  AudioLines,
  Copy,
  Download,
  MessageCircle,
  Pause,
  Pencil,
  Play,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { api } from "../../api/client";
import type { RecordDetail } from "../../api/client";
import { replayCaptionFrames } from "../../domain/captions";
import {
  searchRecord,
  searchRecordText,
  type RecordLanguage,
} from "../../domain/recordSearch";
import {
  correctedSource,
  recordTranscript,
} from "../../domain/recordTranscript";
import { RecordOverview, recordOverview, timelineText } from "./RecordOverview";
import { SearchText } from "./SearchText";
import { RecordParagraphs } from "./RecordParagraph";
import { PlaybackProgress } from "./PlaybackProgress";
import { RecordingDownload } from "./RecordingDownload";
import { setMediaSpeed } from "./mediaSpeed";
import { usePcmPlayback } from "./usePcmPlayback";
import {
  createPlaybackIndex,
  timedSentences,
} from "../../domain/recordSentences";
import { date, downloadBlob, durationClock, time } from "../../lib/format";
import { Dialog } from "../../components/Dialog";
import { NotesDocument } from "../../components/NotesDocument";
import { ErrorNotice } from "../../components/Notifications";
import { languageName } from "../settings/ProductSettings";

export type SummaryStatus = { running: boolean; error?: string | null };

export function RecordView({
  record: r,
  nativePlayback,
  onBack,
  onDelete,
  onChange,
  fail,
  summaryStatus,
}: {
  record: RecordDetail;
  nativePlayback: boolean;
  summaryStatus?: SummaryStatus;
  onBack: () => void;
  onDelete: () => void;
  onChange: (r: RecordDetail) => void;
  fail: (e: unknown) => void;
}) {
  const [split, setSplit] = useState(42),
    [compare, setCompare] = useState(true),
    [follow, setFollow] = useState(true),
    [readView, setReadView] = useState("visual"),
    [segmentEdit, setSegmentEdit] = useState<{
      id: string;
      text: string;
      speaker: string;
    } | null>(null);
  const [tab, setTab] = useState("minutes"),
    [language, setLanguage] = useState<RecordLanguage>("original"),
    [search, setSearch] = useState(""),
    [notes, setNotes] = useState(r.notes || ""),
    [editing, setEditing] = useState(false),
    [savingNotes, setSavingNotes] = useState(false),
    [savingText, setSavingText] = useState(false),
    [title, setTitle] = useState(r.title),
    [fallback, setFallback] = useState(nativePlayback),
    [buffering, setBuffering] = useState(false),
    [audioFailed, setAudioFailed] = useState(false),
    [playing, setPlaying] = useState(false),
    [position, setPosition] = useState(0),
    [rate, setRate] = useState(1),
    [question, setQuestion] = useState(""),
    [answer, setAnswer] = useState(""),
    [working, setWorking] = useState(false),
    [editingTranscript, setEditingTranscript] = useState(false),
    [transcriptDraft, setTranscriptDraft] = useState("");
  const [askOpen, setAskOpen] = useState(false),
    [asking, setAsking] = useState(false);
  const askTrigger = useRef<HTMLButtonElement>(null);
  function closeQuestion() {
    setAskOpen(false);
    askTrigger.current?.focus();
  }
  const titleFocused = useRef(false);
  const titleDraftChanged = useRef(false);
  useEffect(() => {
    if (!titleFocused.current) setTitle(r.title);
  }, [r.title]);
  const summarizing = working || summaryStatus?.running;
  async function generateNotes() {
    setWorking(true);
    try {
      onChange(
        await api<RecordDetail>("generate_record_notes", {
          id: r.id,
          consent: true,
        }),
      );
    } catch (reason) {
      fail(reason);
    } finally {
      setWorking(false);
    }
  }
  async function askQuestion() {
    if (asking || !question.trim()) return;
    setAsking(true);
    try {
      setAnswer(
        (
          await api<{ answer: string }>("ask_record", {
            id: r.id,
            question,
            consent: true,
          })
        ).answer,
      );
    } catch (reason) {
      fail(reason);
    } finally {
      setAsking(false);
    }
  }
  const audio = useRef<HTMLAudioElement>(null);
  const pendingSeek = useRef<{ ms: number; play: boolean } | null>(null);
  const [citationJump, setCitationJump] = useState(0);
  const lastCitationJump = useRef(0);
  const transcriptPane = useRef<HTMLDivElement>(null);
  const replayed = useMemo(
    () => replayCaptionFrames(r.transcriptEvents),
    [r.transcriptEvents],
  );
  const { originals, translations, plainText, transcript } = useMemo(
    () =>
      recordTranscript(
        replayed,
        r.segmentEdits,
        r.transcriptText,
        r.legacyContent,
      ),
    [replayed, r.segmentEdits, r.transcriptText, r.legacyContent],
  );
  const overview = useMemo(
    () => (tab === "overview" ? recordOverview(r, originals, plainText) : null),
    [tab, r, originals, plainText],
  );
  const showMinutes = useCallback(() => setTab("minutes"), []);
  function copyText() {
    if (overview) return overview.text;
    if (tab === "timeline") return timelineText(r.timeline ?? []);
    return editing ? notes : r.notes || transcript;
  }
  const { rows, independent } = useMemo(
    () =>
      plainText
        ? { rows: [], independent: [] }
        : searchRecord(originals, translations, language, search),
    [plainText, originals, translations, language, search],
  );
  const audioUrl = useMemo(() => {
    if (!r.audioAvailable || fallback) return "";
    return convertFileSrc(r.id + ".wav", "recording");
  }, [r.audioAvailable, r.id, fallback]);
  const playbackError = useCallback(
    (error: unknown) => {
      pendingSeek.current = null;
      setAudioFailed(true);
      fail(error);
    },
    [fail],
  );
  const {
    start: playSamples,
    pause: pauseSamples,
    changeRate,
  } = usePcmPlayback(
    r.id,
    nativePlayback,
    setPosition,
    setPlaying,
    setBuffering,
    playbackError,
  );

  const wantsPlayback = useRef(false);
  useEffect(() => {
    const player = audio.current;
    return () => player?.pause();
  }, [audioUrl]);

  const switchToSamples = useCallback(
    (
      player: HTMLAudioElement,
      resume = wantsPlayback.current,
      speed = rate,
    ) => {
      if (!audioUrl || audio.current !== player) return;
      const request = pendingSeek.current;
      pendingSeek.current = null;
      const ms = request?.ms ?? player.currentTime * 1000;
      player.pause();
      setBuffering(false);
      setPlaying(false);
      setPosition(ms);
      setFallback(true);
      if (request?.play || resume) void playSamples(ms, speed);
    },
    [audioUrl, playSamples, rate],
  );

  // Some media engines never report an error after an unsupported seek.
  useEffect(() => {
    const player = audio.current;
    if (!buffering || !player) return;
    const timer = window.setTimeout(() => switchToSamples(player), 4000);
    return () => window.clearTimeout(timer);
  }, [buffering, switchToSamples]);

  const playMedia = useCallback(
    (player: HTMLAudioElement) => {
      wantsPlayback.current = true;
      setBuffering(true);
      void player.play().catch((error) => {
        if (audio.current !== player || error.name === "AbortError") return;
        if (error.name === "NotSupportedError") {
          switchToSamples(player);
          return;
        }
        wantsPlayback.current = false;
        setBuffering(false);
        fail(error);
      });
    },
    [fail, switchToSamples],
  );

  // Blur can save a title immediately before a notes or transcript save.
  // Each response contains the whole record, so apply writes in edit order.
  const pendingSave = useRef(Promise.resolve(true));
  function save(
    patch: Partial<
      Pick<RecordDetail, "title" | "notes" | "transcriptText" | "segmentEdits">
    >,
  ) {
    pendingSave.current = pendingSave.current.then(async () => {
      try {
        onChange(await api<RecordDetail>("update_record", { id: r.id, patch }));
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    });
    return pendingSave.current;
  }
  const seek = useCallback(
    (ms: number, play = false) => {
      if (!r.audioAvailable) return;
      setCompare(true);
      if (fallback) {
        setAudioFailed(false);
        setPosition(ms);
        if (play || playing) void playSamples(ms, rate);
        return;
      }
      const player = audio.current;
      if (player && player.readyState > 0) {
        player.currentTime = ms / 1000;
        setPosition(ms);
        if (play) playMedia(player);
      } else {
        pendingSeek.current = { ms, play: play || !!pendingSeek.current?.play };
        setPosition(ms);
        setBuffering(true);
      }
    },
    [r.audioAvailable, playMedia, fallback, playing, playSamples, rate],
  );
  const listenFromCitation = useCallback(
    (ms: number) => {
      setLanguage((value) => (value === "translation" ? "original" : value));
      setSearch("");
      setCitationJump((value) => value + 1);
      seek(ms, true);
    },
    [seek],
  );
  const visibleText = useMemo(
    () => (plainText ? searchRecordText(transcript, search) : ""),
    [plainText, transcript, search],
  );
  const matches = useMemo(() => {
    if (!search.trim()) return "";
    if (plainText)
      return (visibleText ? visibleText.split("\n").length : 0) + " 行";
    return rows.length + independent.length + " 段";
  }, [search, plainText, visibleText, rows, independent]);
  const noMatches = plainText
    ? !visibleText
    : !rows.length && !independent.length;
  const showSource = !plainText && language !== "translation";
  const sentenceGroups = useMemo(
    () =>
      showSource
        ? originals.map((segment) =>
            timedSentences(segment.text, segment.startMs, segment.endMs),
          )
        : [],
    [originals, showSource],
  );
  const findParagraph = useMemo(
    () => createPlaybackIndex(plainText || !r.audioAvailable ? [] : originals),
    [originals, plainText, r.audioAvailable],
  );
  const currentIndex = findParagraph(position);
  const currentSentence =
    sentenceGroups[currentIndex]?.findIndex(
      (sentence) =>
        sentence.startMs != null &&
        sentence.endMs != null &&
        sentence.startMs <= position &&
        position < sentence.endMs,
    ) ?? -1;
  useEffect(() => {
    const forced = citationJump !== lastCitationJump.current;
    if (!compare || currentIndex < 0 || (!forced && (!playing || !follow)))
      return;
    const pane = transcriptPane.current;
    const sentenceNode =
      currentSentence >= 0
        ? pane?.querySelector(
            `[data-record-sentence="${currentIndex}-${currentSentence}"]`,
          )
        : null;
    const node =
      sentenceNode ?? pane?.querySelector(`#record-segment-${currentIndex}`);
    if (!pane || !node) return;
    lastCitationJump.current = citationJump;
    const bounds = pane.getBoundingClientRect();
    const target = node.getBoundingClientRect();
    if (forced || target.top < bounds.top || target.bottom > bounds.bottom) {
      pane.scrollTo({
        top: pane.scrollTop + target.top - bounds.top - pane.clientHeight / 3,
        behavior: forced ? "auto" : "smooth",
      });
    }
  }, [
    citationJump,
    compare,
    currentIndex,
    currentSentence,
    playing,
    follow,
    search,
    language,
  ]);
  function download() {
    downloadBlob(
      new Blob([r.title + "\n\n" + r.notes + "\n\n" + transcript], {
        type: "text/plain;charset=utf-8",
      }),
      r.title + ".txt",
    );
  }
  return (
    <div className="native-record">
      {audioUrl && (
        <audio
          ref={audio}
          preload="metadata"
          src={audioUrl}
          onLoadedMetadata={(event) => {
            const player = event.currentTarget;
            if (
              !Number.isFinite(player.duration) ||
              player.duration * 1000 + 500 < r.durationMs
            ) {
              switchToSamples(player);
              return;
            }
            if (!setMediaSpeed(player, rate)) {
              switchToSamples(player);
              return;
            }
            const request = pendingSeek.current;
            if (request) {
              pendingSeek.current = null;
              seek(request.ms, request.play);
            }
          }}
          onTimeUpdate={(event) =>
            setPosition(event.currentTarget.currentTime * 1000)
          }
          onPlay={() => setPlaying(true)}
          onWaiting={() => setBuffering(true)}
          onPlaying={() => setBuffering(false)}
          onCanPlay={() => setBuffering(false)}
          onSeeking={() => setBuffering(true)}
          onSeeked={() => setBuffering(false)}
          onPause={() => {
            setPlaying(false);
            setBuffering(false);
          }}
          onEnded={(event) => {
            const player = event.currentTarget;
            if (player.currentTime * 1000 + 500 < r.durationMs)
              switchToSamples(player, true);
            else {
              wantsPlayback.current = false;
              setPlaying(false);
            }
          }}
          onError={(event) => switchToSamples(event.currentTarget)}
        />
      )}
      <header className="native-record-heading">
        <button
          className="record-back"
          aria-label="返回记录列表"
          onClick={onBack}
        >
          <ArrowLeft />
        </button>
        <div>
          <input
            aria-label="记录标题"
            title={title}
            value={title}
            onChange={(e) => {
              titleDraftChanged.current = true;
              setTitle(e.target.value);
            }}
            onFocus={() => {
              titleFocused.current = true;
              titleDraftChanged.current = false;
            }}
            onBlur={() => {
              titleFocused.current = false;
              if (
                titleDraftChanged.current &&
                title.trim() &&
                title !== r.title
              )
                void save({ title });
              else setTitle(r.title);
            }}
          />
          <small>
            {date(r.createdAt)} · {durationClock(r.durationMs)} ·{" "}
            {r.provider || "本地记录"}
            {r.targetLanguage ? " · " + languageName(r.targetLanguage) : ""}
          </small>
        </div>
        <button
          className="record-delete"
          aria-label="删除记录"
          title="删除记录"
          onClick={onDelete}
        >
          <Trash2 />
        </button>
        <button className="record-export" onClick={download}>
          <Download /> 导出
        </button>
        <button
          aria-label="切换原文对照"
          onClick={() => {
            if (compare) {
              wantsPlayback.current = false;
              setBuffering(false);
              audio.current?.pause();
              if (fallback) pauseSamples();
              pendingSeek.current = null;
            }
            setCompare(!compare);
          }}
        >
          {compare ? "收起原文" : "显示原文"}
        </button>
        <button
          ref={askTrigger}
          className="primary record-ask-trigger"
          aria-expanded={askOpen}
          onClick={() => setAskOpen(!askOpen)}
        >
          <MessageCircle size={17} /> 问这条记录
        </button>
      </header>
      <ErrorNotice message={r.error ? `部分内容未完成：${r.error}` : null} />
      <div
        className={"native-record-columns " + (!compare ? "document-only" : "")}
        style={{
          gridTemplateColumns: compare
            ? `${split}fr 8px ${100 - split}fr`
            : undefined,
        }}
      >
        <section className="native-document">
          <div className="native-tabs">
            {[
              ["overview", "概览"],
              ["minutes", "纪要"],
              ["timeline", "时间线"],
            ].map(([id, label]) => (
              <button
                key={id}
                className={tab === id ? "active" : ""}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
            <button
              className="ghost record-edit"
              aria-label={editing ? "继续编辑纪要" : "编辑纪要"}
              onClick={() => {
                setTab("minutes");
                if (!editing) setNotes(r.notes);
                setEditing(true);
              }}
            >
              <Pencil /> <span>{editing ? "继续编辑" : "编辑"}</span>
            </button>
          </div>
          <div className="record-reading-toolbar">
            {tab === "minutes" && !editing && (
              <select
                aria-label="纪要阅读视图"
                value={readView}
                onChange={(e) => setReadView(e.target.value)}
              >
                <option value="visual">图文阅读</option>
                <option value="plain">纯文本</option>
              </select>
            )}
            <button
              disabled={tab === "timeline" && !r.timeline?.length}
              className="ghost small record-copy"
              onClick={() =>
                void navigator.clipboard.writeText(copyText()).catch(fail)
              }
            >
              <Copy /> 复制
            </button>
          </div>
          <div key={tab} className="native-document-scroll">
            {overview ? (
              <RecordOverview
                overview={overview}
                sourceTimes={r.noteSources}
                listen={r.audioAvailable ? listenFromCitation : undefined}
                hasNotes={!!r.notes.trim()}
                onMinutes={showMinutes}
              />
            ) : tab === "timeline" ? (
              r.timeline?.length ? (
                <ol className="record-key-timeline" aria-label="关键时间线">
                  {r.timeline.map((point, index) => (
                    <li key={index}>
                      <div className="timeline-node">
                        {point.startMs != null ? (
                          r.audioAvailable ? (
                            <button
                              className="note-citation"
                              onClick={() => seek(point.startMs!)}
                            >
                              {time(point.startMs)}
                            </button>
                          ) : (
                            <span>{time(point.startMs)}</span>
                          )
                        ) : (
                          <span>{index + 1}</span>
                        )}
                        <h3>{point.title}</h3>
                      </div>
                      <p>{point.summary}</p>
                      {!!point.details.length && (
                        <ul>
                          {point.details.map((detail, i) => (
                            <li key={i}>{detail}</li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="native-empty">
                  <h2>关键时间线</h2>
                  <p>从会话中提炼几个可以回听的重点。</p>
                  <button
                    className="primary"
                    disabled={summarizing}
                    onClick={() => void generateNotes()}
                  >
                    {summarizing ? "正在整理…" : "生成纪要与时间线"}
                  </button>
                  {summaryStatus?.error && (
                    <ErrorNotice message={summaryStatus.error} />
                  )}
                </div>
              )
            ) : editing && tab === "minutes" ? (
              <>
                <textarea
                  aria-label="纪要内容"
                  rows={20}
                  value={notes}
                  disabled={savingNotes}
                  onChange={(e) => setNotes(e.target.value)}
                />
                <button
                  className="primary"
                  disabled={savingNotes}
                  onClick={async () => {
                    setSavingNotes(true);
                    if (await save({ notes })) setEditing(false);
                    setSavingNotes(false);
                  }}
                >
                  {savingNotes ? "保存中…" : "保存纪要"}
                </button>
                <button
                  className="ghost"
                  disabled={savingNotes}
                  onClick={() => setEditing(false)}
                >
                  取消
                </button>
              </>
            ) : r.notes.trim() || (r.diagram && readView === "visual") ? (
              <>
                <NotesDocument
                  plain={readView === "plain"}
                  diagram={r.diagram}
                  text={r.notes}
                  seek={r.audioAvailable ? listenFromCitation : undefined}
                  sourceTimes={r.noteSources}
                />
                {readView === "visual" && !r.diagram && (
                  <div className="record-diagram-empty">
                    <button
                      className="small"
                      disabled={summarizing || !transcript.trim()}
                      onClick={() => void generateNotes()}
                    >
                      {summarizing ? "正在整理…" : "重新整理图文纪要"}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="native-empty">
                <span>✧</span>
                <h2>整理这次会话</h2>
                <p>从原文提炼主题、结论与后续事项。</p>
                <button
                  className="primary"
                  disabled={summarizing || !transcript.trim()}
                  onClick={() => void generateNotes()}
                >
                  {summarizing ? "正在整理…" : "生成纪要与时间线"}
                </button>
                {summaryStatus?.error && (
                  <ErrorNotice message={summaryStatus.error} />
                )}
              </div>
            )}
          </div>
        </section>
        {compare && (
          <>
            <div
              className="record-splitter"
              role="separator"
              tabIndex={0}
              aria-label="调整纪要与原文宽度"
              aria-orientation="vertical"
              aria-valuenow={split}
              aria-valuemin={30}
              aria-valuemax={65}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") setSplit((v) => Math.max(30, v - 2));
                if (e.key === "ArrowRight")
                  setSplit((v) => Math.min(65, v + 2));
              }}
              onPointerDown={(e) => {
                const node = e.currentTarget;
                node.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                const box =
                  e.currentTarget.parentElement!.getBoundingClientRect();
                setSplit(
                  Math.max(
                    30,
                    Math.min(65, ((e.clientX - box.left) / box.width) * 100),
                  ),
                );
              }}
              onPointerUp={(e) =>
                e.currentTarget.releasePointerCapture(e.pointerId)
              }
            >
              <i />
            </div>
            <section className="native-source">
              {r.audioAvailable ? (
                <div className="audio-player">
                  <div className="audio-heading">
                    <b>
                      <AudioLines /> 会话录音
                    </b>
                    <small>
                      {audioFailed ? (
                        <button
                          className="ghost"
                          onClick={() => {
                            setAudioFailed(false);
                            void playSamples(position, rate);
                          }}
                        >
                          重新加载录音
                        </button>
                      ) : buffering ? (
                        "正在缓冲…"
                      ) : null}
                    </small>
                    <RecordingDownload id={r.id} title={r.title} fail={fail} />
                  </div>
                  <PlaybackProgress
                    position={position}
                    duration={r.durationMs}
                    disabled={audioFailed}
                    seek={seek}
                    playButton={
                      <button
                        aria-label={playing ? "暂停录音" : "播放录音"}
                        disabled={audioFailed}
                        onClick={() => {
                          if (fallback) {
                            if (playing) pauseSamples();
                            else
                              void playSamples(
                                position >= r.durationMs ? 0 : position,
                                rate,
                              );
                          } else if (audio.current) {
                            if (playing) {
                              wantsPlayback.current = false;
                              audio.current.pause();
                            } else playMedia(audio.current);
                          }
                        }}
                      >
                        {playing ? <Pause /> : <Play />}
                      </button>
                    }
                  >
                    <span className="audio-spacer" />
                    <button
                      aria-pressed={follow}
                      onClick={() => setFollow(!follow)}
                    >
                      {follow ? "跟随播放" : "自由阅读"}
                    </button>
                    <select
                      aria-label="播放速度"
                      value={rate}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setRate(v);
                        if (fallback && playing) void changeRate(v);
                        const player = audio.current;
                        if (player && !setMediaSpeed(player, v))
                          switchToSamples(player, undefined, v);
                      }}
                    >
                      {[0.75, 1, 1.25, 1.5, 2].map((n) => (
                        <option key={n} value={n}>
                          {n}×
                        </option>
                      ))}
                    </select>
                  </PlaybackProgress>
                </div>
              ) : (
                <small className="no-recording">此记录没有音频</small>
              )}
              <div className="native-source-heading">
                <h3>原文与翻译</h3>
                <button
                  disabled={editingTranscript}
                  onClick={() => {
                    setTranscriptDraft(transcript);
                    setEditingTranscript(true);
                  }}
                >
                  校对
                </button>
                {!plainText && (
                  <select
                    aria-label="显示语言"
                    value={language}
                    onChange={(e) =>
                      setLanguage(e.target.value as RecordLanguage)
                    }
                  >
                    <option value="original">原文</option>
                    <option value="both">双语</option>
                    <option value="translation">译文</option>
                  </select>
                )}
              </div>
              <div className="transcript-search">
                <input
                  type="search"
                  aria-label="搜索当前显示的文本"
                  disabled={editingTranscript}
                  placeholder={
                    plainText
                      ? "搜索记录文本"
                      : language === "original"
                        ? "搜索原文"
                        : language === "translation"
                          ? "搜索译文"
                          : "搜索原文或译文"
                  }
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setSearch("");
                  }}
                />
                {matches && !editingTranscript && (
                  <small role="status">{matches}</small>
                )}
              </div>
              <div className="native-transcript-scroll" ref={transcriptPane}>
                {editingTranscript ? (
                  <>
                    {!plainText && (
                      <p>
                        全文校对保存后将以纯文本显示。若要保留逐句跟读，请取消并使用段落旁的校对按钮。
                      </p>
                    )}
                    <textarea
                      aria-label="校对文本"
                      disabled={savingText}
                      rows={18}
                      value={transcriptDraft}
                      onChange={(e) => setTranscriptDraft(e.target.value)}
                    />
                    <button
                      disabled={
                        savingText ||
                        !transcriptDraft.trim() ||
                        transcriptDraft === transcript
                      }
                      onClick={async () => {
                        setSavingText(true);
                        if (await save({ transcriptText: transcriptDraft })) {
                          setEditingTranscript(false);
                          setSearch("");
                        }
                        setSavingText(false);
                      }}
                    >
                      {savingText ? "保存中…" : "保存校对"}
                    </button>
                    <button
                      disabled={savingText}
                      onClick={() => setEditingTranscript(false)}
                    >
                      取消
                    </button>
                  </>
                ) : noMatches ? (
                  <p role="status">
                    {search.trim()
                      ? "没有匹配的内容"
                      : language === "translation" && !plainText
                        ? "暂无译文"
                        : "暂无文本"}
                  </p>
                ) : plainText ? (
                  <pre>
                    <SearchText query={search.trim()} text={visibleText} />
                  </pre>
                ) : (
                  <RecordParagraphs
                    query={search.trim()}
                    rows={rows}
                    independent={independent}
                    language={language}
                    sentenceGroups={sentenceGroups}
                    currentIndex={currentIndex}
                    currentSentence={currentSentence}
                    audioAvailable={r.audioAvailable}
                    seek={seek}
                    edit={setSegmentEdit}
                  />
                )}
              </div>
            </section>
          </>
        )}
      </div>
      <div className="record-ask-float">
        {askOpen && (
          <section
            className="record-ask-panel"
            aria-label="问这条记录"
            onKeyDown={(event) => {
              if (event.key === "Escape" && !event.nativeEvent.isComposing)
                closeQuestion();
            }}
          >
            <header>
              <h3>
                <Sparkles size={16} /> 问这条记录
              </h3>
              <button
                className="ghost"
                aria-label="收起提问"
                onClick={closeQuestion}
              >
                <X size={16} />
              </button>
            </header>
            <div className="record-prompts">
              {["提炼核心结论", "列出待办事项", "有哪些未解决的问题？"].map(
                (prompt) => (
                  <button key={prompt} onClick={() => setQuestion(prompt)}>
                    {prompt}
                  </button>
                ),
              )}
            </div>
            {answer && (
              <div className="record-answer">
                <NotesDocument text={answer} seek={seek} />
              </div>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void askQuestion();
              }}
            >
              <input
                autoFocus
                aria-label="问题"
                placeholder="向 AI 提问关于这场会议的内容…"
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
              />
              <button
                className="primary"
                aria-label="发送问题"
                disabled={asking || !question.trim()}
              >
                {asking ? "查询中…" : <ArrowUpRight />}
              </button>
            </form>
          </section>
        )}
      </div>
      {segmentEdit && (
        <Dialog
          title="校对段落"
          close={() => {
            if (!savingText) setSegmentEdit(null);
          }}
        >
          <label className="edit-label">
            说话人
            <input
              aria-label="说话人"
              disabled={savingText}
              value={segmentEdit.speaker}
              onChange={(e) =>
                setSegmentEdit({ ...segmentEdit, speaker: e.target.value })
              }
            />
          </label>
          <textarea
            aria-label="段落内容"
            disabled={savingText}
            rows={8}
            value={segmentEdit.text}
            onChange={(e) =>
              setSegmentEdit({ ...segmentEdit, text: e.target.value })
            }
          />
          <div className="dialog-actions">
            <button disabled={savingText} onClick={() => setSegmentEdit(null)}>
              取消
            </button>
            <button
              className="primary"
              disabled={savingText}
              onClick={async () => {
                setSavingText(true);
                const edits = {
                  ...r.segmentEdits,
                  [segmentEdit.id]: {
                    text: segmentEdit.text,
                    speaker: segmentEdit.speaker,
                  },
                };
                const source = correctedSource(originals, edits);
                if (await save({ segmentEdits: edits, transcriptText: source }))
                  setSegmentEdit(null);
                setSavingText(false);
              }}
            >
              {savingText ? "保存中…" : "保存修改"}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
