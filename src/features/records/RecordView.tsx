import { useEffect, useMemo, useRef, useState } from "react";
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
import { api } from "../../api/client";
import type { RecordDetail } from "../../api/client";
import {
  applyCaptionFrame,
  createCaptionState,
  exportCaptions,
} from "../../domain/captions";
import type { CaptionSegment } from "../../domain/captions";
import { timedSentences } from "../../domain/recordSentences";
import { date, downloadBlob, time } from "../../lib/format";
import { Dialog } from "../../components/Dialog";
import { MeetingDiagram } from "../../components/MeetingDiagram";
import { NotesDocument } from "../../components/NotesDocument";
import { ErrorNotice } from "../../components/Notifications";
import { languageName } from "../settings/ProductSettings";

export type SummaryStatus = { running: boolean; error?: string | null };

function replay(record: RecordDetail) {
  let c = createCaptionState(Number.MAX_SAFE_INTEGER);
  if (record.transcriptEvents[0])
    c.sessionId = record.transcriptEvents[0].session_id;
  for (const event of record.transcriptEvents) c = applyCaptionFrame(c, event);
  return c;
}

export function RecordView({
  record: r,
  onBack,
  onDelete,
  onChange,
  fail,
  summaryStatus,
}: {
  record: RecordDetail;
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
    [language, setLanguage] = useState("original"),
    [search, setSearch] = useState(""),
    [notes, setNotes] = useState(r.notes || ""),
    [editing, setEditing] = useState(false),
    [title, setTitle] = useState(r.title),
    [audioUrl, setAudioUrl] = useState(""),
    [loading, setLoading] = useState(false),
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
  const c = useMemo(() => {
    const state = replay(r);
    state.confirmed = state.confirmed.map((segment) =>
      r.segmentEdits?.[segment.id]
        ? { ...segment, ...r.segmentEdits[segment.id] }
        : segment,
    );
    return state;
  }, [r]);
  const originals = useMemo(
    () => c.confirmed.filter((s) => s.lane === "original"),
    [c],
  );
  const translations = useMemo(
    () => c.confirmed.filter((s) => s.lane === "translation"),
    [c],
  );
  const translationsBySource = useMemo(() => {
    const bySourceId = new Map<string, CaptionSegment>();
    const byProviderId = new Map<string, CaptionSegment>();
    for (const seg of translations) {
      if (seg.externalTranslation?.sourceSegmentId) {
        bySourceId.set(seg.externalTranslation.sourceSegmentId, seg);
      }
      if (seg.providerItemId) {
        byProviderId.set(seg.providerItemId, seg);
      }
    }
    return { bySourceId, byProviderId };
  }, [translations]);
  useEffect(() => {
    let disposed = false,
      url = "";
    if (!r.audioAvailable) return;
    setLoading(true);
    void (async () => {
      const chunks: Uint8Array[] = [];
      let offset = 0,
        total = 1;
      while (offset < total) {
        const result = await api<{ data: string; totalBytes: number }>(
          "read_record_audio",
          { id: r.id, offset, length: 1024 * 1024 },
        );
        if (disposed) return;
        const raw = atob(result.data);
        const bytes = Uint8Array.from(raw, (x) => x.charCodeAt(0));
        if (!bytes.length) throw Error("录音读取不完整");
        chunks.push(bytes);
        offset += bytes.length;
        total = result.totalBytes;
      }
      url = URL.createObjectURL(
        new Blob(chunks as BlobPart[], { type: "audio/wav" }),
      );
      if (!disposed) setAudioUrl(url);
    })()
      .catch(fail)
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [r.id]);
  const save = async (patch: Record<string, unknown>) => {
    try {
      onChange(await api<RecordDetail>("update_record", { id: r.id, patch }));
      setEditing(false);
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };
  function seek(ms: number, play = false) {
    if (!r.audioAvailable) return;
    const player = audio.current;
    if (player && player.readyState > 0) {
      player.currentTime = ms / 1000;
      setPosition(ms);
      if (play) void player.play().catch(fail);
    } else {
      pendingSeek.current = { ms, play };
      setCompare(true);
    }
  }
  function listenFromCitation(ms: number) {
    setLanguage((value) => (value === "translation" ? "original" : value));
    setSearch("");
    setCitationJump((value) => value + 1);
    seek(ms, true);
  }
  const transcript = r.transcriptText || r.legacyContent || exportCaptions(c);
  const sentenceGroups = useMemo(
    () =>
      originals.map((segment) =>
        timedSentences(segment.text, segment.startMs, segment.endMs),
      ),
    [originals],
  );
  const currentIndex = originals.reduce(
    (last, segment, index) =>
      segment.startMs != null &&
      segment.endMs != null &&
      segment.startMs <= position &&
      position < segment.endMs
        ? index
        : last,
    -1,
  );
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
    if (forced && pendingSeek.current) return;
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
            {date(r.createdAt)} · {time(r.durationMs)} ·{" "}
            {r.provider || "本地记录"}
            {r.targetLanguage ? " · " + languageName(r.targetLanguage) : ""}
          </small>
        </div>
        <button className="record-delete" onClick={onDelete}>
          <Trash2 /> 删除
        </button>
        <button className="record-export" onClick={download}>
          <Download /> 导出
        </button>
        <button aria-label="切换原文对照" onClick={() => setCompare(!compare)}>
          {compare ? "收起原文" : "显示原文"}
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
              onClick={() => {
                setNotes(r.notes || "");
                setEditing(true);
              }}
            >
              <Pencil /> 编辑
            </button>
          </div>
          <div className="record-reading-toolbar">
            <select
              aria-label="纪要阅读视图"
              value={readView}
              onChange={(e) => setReadView(e.target.value)}
            >
              <option value="visual">图文阅读</option>
              <option value="plain">纯文本</option>
            </select>
            <button
              className="ghost small record-copy"
              onClick={() =>
                void navigator.clipboard
                  .writeText(r.notes || transcript)
                  .catch(fail)
              }
            >
              <Copy /> 复制
            </button>
          </div>
          <div className="native-document-scroll">
            {tab === "timeline" ? (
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
            ) : editing ? (
              <>
                <textarea
                  aria-label="纪要内容"
                  rows={20}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
                <button
                  className="primary"
                  onClick={() => void save({ notes })}
                >
                  保存纪要
                </button>
              </>
            ) : r.notes || r.timeline?.length ? (
              <>
                {readView === "visual" &&
                  (r.diagram ? (
                    <MeetingDiagram diagram={r.diagram} />
                  ) : (
                    <div className="record-diagram-empty">
                      <p>重新整理可生成内容关系图。</p>
                      <button
                        className="small"
                        disabled={summarizing}
                        onClick={() => void generateNotes()}
                      >
                        {summarizing ? "正在整理…" : "生成图文纪要"}
                      </button>
                    </div>
                  ))}
                {r.notes && (
                  <NotesDocument
                    plain={readView === "plain"}
                    text={
                      tab === "overview" && readView !== "plain"
                        ? r.notes.split("\n").slice(0, 18).join("\n")
                        : r.notes
                    }
                    seek={r.audioAvailable ? listenFromCitation : undefined}
                    sourceTimes={r.noteSources}
                  />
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
                <small>会将本条记录的转录文字发送至 OpenAI。</small>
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
              <div className="audio-player">
                <div className="audio-heading">
                  <b>
                    <AudioLines /> 会话录音
                  </b>
                  <small>
                    {loading
                      ? "正在加载…"
                      : r.audioAvailable
                        ? "本地录音"
                        : "此记录没有音频"}
                  </small>
                </div>
                <audio
                  ref={audio}
                  src={audioUrl || undefined}
                  onLoadedMetadata={() => {
                    const request = pendingSeek.current;
                    if (request) {
                      pendingSeek.current = null;
                      seek(request.ms, request.play);
                    }
                  }}
                  onTimeUpdate={() =>
                    setPosition((audio.current?.currentTime || 0) * 1000)
                  }
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onEnded={() => setPlaying(false)}
                  onError={() => fail("无法播放这条录音。")}
                />
                <input
                  aria-label="播放进度"
                  type="range"
                  min="0"
                  max={Math.max(r.durationMs, 1)}
                  value={position}
                  onChange={(e) => seek(Number(e.target.value))}
                  disabled={!audioUrl}
                />
                <div className="audio-controls">
                  <button
                    aria-label={playing ? "暂停录音" : "播放录音"}
                    disabled={!audioUrl}
                    onClick={() => {
                      if (audio.current) {
                        if (playing) audio.current.pause();
                        else void audio.current.play().catch(fail);
                      }
                    }}
                  >
                    {playing ? <Pause /> : <Play />}
                  </button>
                  <span>
                    {time(position)} / {time(r.durationMs)}
                  </span>
                  <span className="audio-spacer" />
                  <button
                    aria-pressed={follow}
                    onClick={() => setFollow(!follow)}
                  >
                    {follow ? "跟随播放" : "自由阅读"}
                  </button>
                  <small
                    className="sentence-timing-label"
                    title="录音按段落保存时间，句子位置根据段落时长估算。"
                  >
                    句子位置估算
                  </small>
                  <select
                    aria-label="播放速度"
                    value={rate}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setRate(v);
                      if (audio.current) audio.current.playbackRate = v;
                    }}
                  >
                    {[0.75, 1, 1.25, 1.5, 2].map((n) => (
                      <option key={n} value={n}>
                        {n}×
                      </option>
                    ))}
                  </select>
                  {audioUrl && (
                    <a href={audioUrl} download={r.title + ".wav"}>
                      ↓ 下载
                    </a>
                  )}
                </div>
              </div>
              <div className="native-source-heading">
                <h3>原文与翻译</h3>
                <button
                  onClick={() => {
                    setTranscriptDraft(transcript);
                    setEditingTranscript(true);
                  }}
                >
                  校对
                </button>
                <select
                  aria-label="显示语言"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option value="original">原文</option>
                  <option value="both">双语</option>
                  <option value="translation">译文</option>
                </select>
              </div>
              <input
                placeholder="搜索原文"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="native-transcript-scroll" ref={transcriptPane}>
                {editingTranscript ? (
                  <>
                    <textarea
                      aria-label="校对文本"
                      rows={18}
                      value={transcriptDraft}
                      onChange={(e) => setTranscriptDraft(e.target.value)}
                    />
                    <button
                      onClick={() => {
                        void save({ transcriptText: transcriptDraft }).then(
                          (saved) => {
                            if (saved) setEditingTranscript(false);
                          },
                        );
                      }}
                    >
                      保存校对
                    </button>
                    <button onClick={() => setEditingTranscript(false)}>
                      取消
                    </button>
                  </>
                ) : (r.transcriptText &&
                    !Object.keys(r.segmentEdits || {}).length) ||
                  r.legacyContent ? (
                  <pre>{transcript}</pre>
                ) : (
                  originals.map((s, index) => {
                    if (!s.text.toLowerCase().includes(search.toLowerCase()))
                      return null;
                    const translation =
                      translationsBySource.bySourceId.get(s.id) ??
                      (s.providerItemId
                        ? translationsBySource.byProviderId.get(
                            s.providerItemId,
                          )
                        : undefined);
                    return (
                      <article id={"record-segment-" + index} key={s.id}>
                        <header>
                          <span>
                            ◉ {s.speaker ? "说话人 " + s.speaker : "发言者"}
                          </span>
                          <button onClick={() => seek(s.startMs || 0)}>
                            {time(s.startMs || 0)}
                          </button>
                          <button
                            className="paragraph-edit"
                            aria-label={"校对段落 " + time(s.startMs || 0)}
                            onClick={() =>
                              setSegmentEdit({
                                id: s.id,
                                text: s.text,
                                speaker: s.speaker || "",
                              })
                            }
                          >
                            <Pencil />
                          </button>
                        </header>
                        {language !== "translation" && (
                          <p>
                            {sentenceGroups[index].map(
                              (sentence, sentenceIndex) => (
                                <span
                                  key={sentenceIndex}
                                  data-record-sentence={`${index}-${sentenceIndex}`}
                                  className={
                                    index === currentIndex &&
                                    sentenceIndex === currentSentence
                                      ? "record-sentence-active"
                                      : undefined
                                  }
                                >
                                  {sentence.text}
                                </span>
                              ),
                            )}
                          </p>
                        )}
                        {language !== "original" && translation && (
                          <p className="translated">
                            {translation.text}
                            <button
                              className="paragraph-edit"
                              aria-label="校对译文"
                              onClick={() =>
                                setSegmentEdit({
                                  id: translation.id,
                                  text: translation.text,
                                  speaker: translation.speaker || "",
                                })
                              }
                            >
                              <Pencil />
                            </button>
                          </p>
                        )}
                      </article>
                    );
                  })
                )}
                {r.provider === "soniox" && language !== "original" && (
                  <section>
                    <h3>译文</h3>
                    {translations.map((t) => (
                      <p key={t.id}>{t.text}</p>
                    ))}
                  </section>
                )}
              </div>
            </section>
          </>
        )}
      </div>
      <div className="record-ask-float">
        {askOpen && (
          <section className="record-ask-panel" aria-label="问这条记录">
            <header>
              <h3>
                <Sparkles size={16} /> 问这条记录
              </h3>
              <button
                className="ghost"
                aria-label="收起提问"
                onClick={() => setAskOpen(false)}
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
                aria-label="问题"
                placeholder="提问时将原文发送至 OpenAI"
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
        <button
          className="primary record-ask-trigger"
          aria-expanded={askOpen}
          onClick={() => setAskOpen(!askOpen)}
        >
          <MessageCircle size={17} /> 问这条记录
        </button>
      </div>
      {segmentEdit && (
        <Dialog title="校对段落" close={() => setSegmentEdit(null)}>
          <label className="edit-label">
            说话人
            <input
              aria-label="说话人"
              value={segmentEdit.speaker}
              onChange={(e) =>
                setSegmentEdit({ ...segmentEdit, speaker: e.target.value })
              }
            />
          </label>
          <textarea
            aria-label="段落内容"
            rows={8}
            value={segmentEdit.text}
            onChange={(e) =>
              setSegmentEdit({ ...segmentEdit, text: e.target.value })
            }
          />
          <div className="dialog-actions">
            <button onClick={() => setSegmentEdit(null)}>取消</button>
            <button
              className="primary"
              onClick={() => {
                const edits = {
                  ...r.segmentEdits,
                  [segmentEdit.id]: {
                    text: segmentEdit.text,
                    speaker: segmentEdit.speaker,
                  },
                };
                const source = originals
                  .map(
                    (x) =>
                      `[${time(x.startMs || 0)}] ${edits[x.id]?.speaker || x.speaker || "发言者"}：${edits[x.id]?.text ?? x.text}`,
                  )
                  .join("\n");
                void save({ segmentEdits: edits, transcriptText: source }).then(
                  (saved) => {
                    if (saved) setSegmentEdit(null);
                  },
                );
              }}
            >
              保存修改
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
