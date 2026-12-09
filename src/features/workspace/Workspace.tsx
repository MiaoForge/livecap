import { useEffect, useRef, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { PhysicalPosition } from "@tauri-apps/api/dpi";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { currentMonitor } from "@tauri-apps/api/window";
import {
  Captions as CaptionsIcon,
  Check,
  Play,
  UsersRound,
} from "lucide-react";
import { api, defaults, desktop } from "../../api/client";
import type {
  Knowledge,
  KnowledgeLibrary,
  KnowledgeUsageEntry,
  LiveSummary,
  RecordDetail,
  RecordSummary,
  Settings,
  Usage,
  UsageEntry,
} from "../../api/client";
import { applyCaptionFrame, createCaptionState } from "../../domain/captions";
import type { TranscriptFrame } from "../../domain/captions";
import {
  loadStartupResources,
  type StartupResource,
} from "../../domain/startup";
import { useHashNavigation } from "../../hooks/useHashNavigation";
import { formatError, isActiveSessionStatus } from "../../lib/format";
import { Dialog } from "../../components/Dialog";
import { LiveSession } from "../../components/LiveSession";
import { useNotify } from "../../components/Notifications";
import { WorkspaceNavigation } from "../../components/WorkspaceNavigation";
import {
  getCaptionWindowPlacement,
  type CaptionSnapshot,
  type SessionStatus,
} from "../captions/CaptionWindow";
import { ProductKnowledge } from "../knowledge/ProductKnowledge";
import type { LearnedTerm } from "../knowledge/ProductKnowledge";
import { RecordList } from "../records/RecordList";
import { RecordView, type SummaryStatus } from "../records/RecordView";
import { ProductSettings, languageName } from "../settings/ProductSettings";
import { Onboarding } from "./Onboarding";
import { UsageView } from "../usage/UsageView";

export function Workspace() {
  const notify = useNotify();
  const [mode, setMode] = useState<"subtitle" | "meeting">("subtitle");
  const overlayPlaced = useRef(false);
  const [compositorManagesCaptions, setCompositorManagesCaptions] =
    useState(false);
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  const [learned, setLearned] = useState<LearnedTerm[]>([]);
  const [meetingTopic, setMeetingTopic] = useState("");
  const [usageEntries, setUsageEntries] = useState<UsageEntry[]>([]);
  const [knowledgeUsage, setKnowledgeUsage] = useState<KnowledgeUsageEntry[]>(
    [],
  );
  const recordRequest = useRef(0);
  const { page, navigate: setPage } = useHashNavigation(() => {
    recordRequest.current += 1;
    setRecord(null);
    setQuery("");
  });
  const [settings, setSettings] = useState(defaults),
    [keys, setKeys] = useState<Partial<Record<Settings["provider"], boolean>>>(
      {},
    );
  const [status, setStatus] = useState<SessionStatus>({ state: "idle" }),
    [captions, setCaptions] = useState(createCaptionState),
    [usage, setUsage] = useState<Usage | null>(null),
    [records, setRecords] = useState<RecordSummary[]>([]),
    [record, setRecord] = useState<RecordDetail | null>(null);
  const [libraries, setLibraries] = useState<KnowledgeLibrary[]>([]);
  const [libraryId, setLibraryId] = useState<string | null>(null);
  const selectedLibrary =
    libraries.find((library) => library.id === libraryId) ?? libraries[0];
  const knowledge = selectedLibrary?.cache ?? null;
  const [startupFailures, setStartupFailures] = useState<StartupResource[]>([]);
  const failed = (resource: StartupResource) =>
    startupFailures.includes(resource);
  const [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [consent, setConsent] = useState(false),
    [generating, setGenerating] = useState(false),
    [query, setQuery] = useState("");
  const snapshotRef = useRef<CaptionSnapshot | null>(null);
  useEffect(() => {
    snapshotRef.current = { captions, status, settings, mode };
  }, [captions, status, settings, mode]);
  const active = isActiveSessionStatus(status.state);
  const [liveSummary, setLiveSummary] = useState<LiveSummary | null>(null);
  const [deleteRecord, setDeleteRecord] = useState<RecordSummary | null>(null);
  const [deletingRecord, setDeletingRecord] = useState(false);
  function requestDeleteRecord(item: RecordSummary) {
    setDeleteRecord(item);
  }
  const openRecordId = useRef<number | null>(null);
  useEffect(() => {
    openRecordId.current = record?.id ?? null;
  }, [record]);
  const [summaryStatus, setSummaryStatus] = useState<
    Record<number, SummaryStatus>
  >({});
  const fail = (e: unknown) => notify(formatError(e));
  async function refreshLibraries(preferred?: Knowledge) {
    const next = await api<KnowledgeLibrary[]>("list_knowledge_libraries");
    setLibraries(next);
    setLibraryId(
      (current) =>
        (preferred
          ? next.find(
              (library) =>
                library.cache.domain === preferred.domain &&
                library.cache.focus === preferred.focus,
            )?.id
          : undefined) ??
        (next.some((library) => library.id === current)
          ? current
          : (next[0]?.id ?? null)),
    );
  }
  const setKnowledge = (next: Knowledge) =>
    void refreshLibraries(next).catch(fail);
  async function toggleLibrary(id: string, enabled: boolean) {
    try {
      await api("set_knowledge_enabled", { libraryId: id, enabled });
      await refreshLibraries();
    } catch (error) {
      fail(error);
    }
  }
  async function refresh() {
    const [r, u, k] = await Promise.all([
      api<RecordSummary[]>("list_records"),
      api<UsageEntry[]>("list_usage"),
      api<KnowledgeUsageEntry[]>("list_knowledge_usage"),
    ]);
    setRecords(r);
    setUsageEntries(u);
    setKnowledgeUsage(k);
  }
  useEffect(() => {
    if (!desktop) {
      setReady(true);
      return;
    }
    let disposed = false;
    const subscriptions = [
      listen<SessionStatus>("session-status", (e) => {
        const wasActive = [
          "connecting",
          "listening",
          "paused",
          "stopping",
        ].includes(snapshotRef.current?.status.state ?? "");
        setStatus(e.payload);
        if (wasActive && ["idle", "error"].includes(e.payload.state)) {
          void WebviewWindow.getByLabel("captions")
            .then((window) => window?.hide())
            .catch(fail);
        }
        if (
          ["idle", "error"].includes(e.payload.state) &&
          modeRef.current === "subtitle"
        )
          setCaptions(createCaptionState());
        if (e.payload.message) notify(e.payload.message);
        if (["idle", "error"].includes(e.payload.state))
          void refresh().catch(fail);
      }),
      listen<TranscriptFrame>("transcript", (e) =>
        setCaptions((c) => applyCaptionFrame(c, e.payload)),
      ),
      listen<Usage>("session-usage", (e) => {
        if (e.payload.session_id === snapshotRef.current?.captions.sessionId)
          setUsage(e.payload);
      }),
      listen<LiveSummary>("session-summary", (e) => {
        if (e.payload.sessionId === snapshotRef.current?.captions.sessionId)
          setLiveSummary(e.payload);
      }),
      listen<{ candidates: LearnedTerm[] }>("session-terms", (e) =>
        setLearned(e.payload.candidates),
      ),
      listen<string>("translation-warning", (e) =>
        notify(e.payload, "warning"),
      ),
      listen<{ id: number }>("records-updated", (event) => {
        void refresh().catch(fail);
        const id = event.payload.id;
        if (openRecordId.current === id)
          void api<RecordDetail>("get_record", { id })
            .then((next) =>
              setRecord((current) => (current?.id === id ? next : current)),
            )
            .catch(fail);
      }),
      listen<SummaryStatus & { id: number }>(
        "record-summary-status",
        (event) => {
          const { id, ...summary } = event.payload;
          setSummaryStatus((current) => ({ ...current, [id]: summary }));
        },
      ),
      listen("usage-updated", () => void refresh().catch(fail)),
      listen<string>("knowledge-learning", (e) => notify(e.payload, "info")),
      listen("knowledge-updated", () => void refreshLibraries().catch(fail)),
      listen(
        "livecap-stop-request",
        () => void api("stop_session").catch(fail),
      ),
      listen("livecap-caption-ready", () => {
        if (snapshotRef.current)
          void emit("livecap-caption-state", snapshotRef.current);
      }),
    ];
    void loadStartupResources({
      settings: () => api<Settings>("load_settings"),
      openaiKey: () => api<boolean>("has_api_key", { provider: "openai" }),
      sonioxKey: () => api<boolean>("has_api_key", { provider: "soniox" }),
      libraries: () => api<KnowledgeLibrary[]>("list_knowledge_libraries"),
      records: () => api<RecordSummary[]>("list_records"),
      usage: () => api<UsageEntry[]>("list_usage"),
      knowledgeUsage: () => api<KnowledgeUsageEntry[]>("list_knowledge_usage"),
    }).then((results) => {
      if (disposed) return;
      const failures = (Object.keys(results) as StartupResource[]).filter(
        (key) => results[key].status === "rejected",
      );
      setStartupFailures(failures);
      if (results.settings.status === "fulfilled")
        setSettings({ ...defaults, ...results.settings.value });
      setKeys({
        ...(results.openaiKey.status === "fulfilled" && {
          openai: results.openaiKey.value,
        }),
        ...(results.sonioxKey.status === "fulfilled" && {
          soniox: results.sonioxKey.value,
        }),
      });
      if (results.libraries.status === "fulfilled") {
        setLibraries(results.libraries.value);
        setLibraryId(results.libraries.value[0]?.id ?? null);
      }
      if (results.records.status === "fulfilled")
        setRecords(results.records.value);
      if (results.usage.status === "fulfilled")
        setUsageEntries(results.usage.value);
      if (results.knowledgeUsage.status === "fulfilled")
        setKnowledgeUsage(results.knowledgeUsage.value);
      if (failures.length) notify("部分数据加载失败，请查看对应页面并重试。");
      setReady(true);
    });
    subscriptions.forEach((subscription) => void subscription.catch(fail));
    return () => {
      disposed = true;
      subscriptions.forEach((p) => void p.then((f) => f()).catch(() => {}));
    };
  }, []);
  useEffect(() => {
    if (desktop)
      void emit("livecap-caption-state", {
        captions,
        status,
        settings,
        mode,
      }).catch(fail);
  }, [captions, status, settings, mode]);
  useEffect(() => {
    if (desktop)
      void getCaptionWindowPlacement()
        .then(setCompositorManagesCaptions)
        .catch(fail);
  }, []);
  async function overlay() {
    const w = await WebviewWindow.getByLabel("captions");
    if (w) {
      if (!overlayPlaced.current && !(await getCaptionWindowPlacement())) {
        const monitor = await currentMonitor();
        if (monitor) {
          const size = await w.outerSize();
          await w.setPosition(
            new PhysicalPosition(
              monitor.position.x +
                Math.max(0, (monitor.size.width - size.width) / 2),
              monitor.position.y +
                Math.max(
                  0,
                  monitor.size.height - size.height - 65 * monitor.scaleFactor,
                ),
            ),
          );
        }
        overlayPlaced.current = true;
      }
      await w.show();
      await emit("livecap-caption-state", snapshotRef.current);
    }
  }
  async function start() {
    setConsent(false);
    setBusy(true);
    const next = createCaptionState();
    setCaptions(next);
    setUsage(null);
    setLiveSummary(null);
    try {
      await api("save_settings", { settings });
      await api("start_session", {
        consent: true,
        provider: settings.provider,
        sessionId: next.sessionId,
        mode,
        meetingTopic: mode === "meeting" ? meetingTopic.trim() : undefined,
      });
      setPage("session");
      await overlay();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function pauseMeeting() {
    setBusy(true);
    try {
      await api("set_meeting_paused", { paused: status.state !== "paused" });
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }
  async function stop() {
    setBusy(true);
    try {
      await api("stop_session");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function confirmDeleteRecord() {
    if (!deleteRecord || deletingRecord) return;
    setDeletingRecord(true);
    try {
      await api("delete_record", { id: deleteRecord.id });
      setRecords((current) => current.filter((r) => r.id !== deleteRecord.id));
      setRecord((current) =>
        current?.id === deleteRecord.id ? null : current,
      );
      setDeleteRecord(null);
      await refresh();
    } catch (e) {
      fail(e);
    } finally {
      setDeletingRecord(false);
    }
  }

  async function openRecord(id: number) {
    const request = ++recordRequest.current;
    setBusy(true);
    try {
      const next = await api<RecordDetail>("get_record", { id });
      if (request !== recordRequest.current) return;
      setRecord(next);
      setPage("records");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const nav = (p: string) => {
    recordRequest.current += 1;
    setPage(p);
    setRecord(null);
    setQuery("");
  };
  async function finishOnboarding() {
    try {
      const next = { ...settings, onboardingComplete: true };
      await api("save_settings", { settings: next });
      setSettings(next);
      setPage("home");
    } catch (e) {
      fail(e);
    }
  }
  async function saveSettings(next: Settings) {
    try {
      await api("save_settings", { settings: next });
      setSettings(next);
    } catch (e) {
      fail(e);
    }
  }
  if (ready && desktop && !failed("settings") && !settings.onboardingComplete) {
    return (
      <Onboarding
        settings={settings}
        keys={keys}
        mode={mode}
        onModeChange={setMode}
        onSaveSettings={saveSettings}
        onKeysChange={setKeys}
        onFinish={finishOnboarding}
      />
    );
  }
  const providerLabel = settings.provider === "openai" ? "OpenAI" : "Soniox";
  const providerConnected = Boolean(keys[settings.provider]);
  return (
    <>
      <aside className="sidebar">
        <a
          className="brand"
          href="#home"
          onClick={(event) => {
            event.preventDefault();
            nav("home");
          }}
        >
          <span className="brand-icon">
            <i />
            <i />
            <i />
            <i />
          </span>
          Livecap
        </a>
        <WorkspaceNavigation
          page={page}
          active={active}
          generating={generating}
          recordCount={records.length}
          onNavigate={nav}
        />
        <div className="sidebar-status">
          <i className={providerConnected ? "connected" : ""} />
          <span>
            {providerConnected ? `${providerLabel} 已连接` : "未连接服务"}
          </span>
        </div>
      </aside>
      <div className={page === "usage" ? "shell usage-shell" : "shell"}>
        <main
          aria-busy={!ready}
          className={
            record
              ? "native-record-main"
              : page === "usage"
                ? "native-usage-main"
                : page === "session"
                  ? "native-session-main"
                  : ""
          }
        >
          {!ready ? (
            <p role="status">正在读取本地数据…</p>
          ) : record ? (
            <RecordView
              key={record.id}
              summaryStatus={summaryStatus[record.id]}
              record={record}
              onBack={() => setRecord(null)}
              onDelete={() => requestDeleteRecord(record)}
              onChange={(r) => {
                setRecord(r);
                void refresh();
              }}
              fail={fail}
            />
          ) : (
            <>
              {page === "home" && (
                <>
                  <header className="home-hero-head">
                    <h1>听懂，然后留下收获。</h1>
                    <button
                      type="button"
                      className="home-route-chip"
                      onClick={() => nav("settings")}
                    >
                      自动识别 → {languageName(settings.targetLanguage)} ·{" "}
                      {providerLabel}
                    </button>
                  </header>
                  <div className="native-mode-picker">
                    <button
                      disabled={active}
                      className={mode === "subtitle" ? "selected" : ""}
                      aria-pressed={mode === "subtitle"}
                      onClick={() => setMode("subtitle")}
                    >
                      <div className="mode-card-top">
                        <span className="mode-icon">
                          <CaptionsIcon />
                        </span>
                        {mode === "subtitle" && (
                          <span className="mode-check" aria-hidden="true">
                            <Check size={12} />
                          </span>
                        )}
                      </div>
                      <h2>字幕翻译</h2>
                      <p>看视频、直播或外语课程，悬浮窗实时双语显示</p>
                    </button>
                    <button
                      disabled={active}
                      className={mode === "meeting" ? "selected" : ""}
                      aria-pressed={mode === "meeting"}
                      onClick={() => setMode("meeting")}
                    >
                      <div className="mode-card-top">
                        <span className="mode-icon">
                          <UsersRound />
                        </span>
                        {mode === "meeting" && (
                          <span className="mode-check" aria-hidden="true">
                            <Check size={12} />
                          </span>
                        )}
                      </div>
                      <h2>会议翻译</h2>
                      <p>同步录音与双语转录，会后自动生成纪要与时间线</p>
                    </button>
                  </div>
                  <section className="native-start">
                    <span className="launch-mode-pill">
                      当前：{mode === "subtitle" ? "字幕翻译" : "会议翻译"}
                    </span>
                    {mode === "meeting" ? (
                      <input
                        className="launch-topic-input"
                        maxLength={160}
                        value={meetingTopic}
                        disabled={active}
                        onChange={(e) => setMeetingTopic(e.target.value)}
                        placeholder="添加会议主题或关键词（可选）…"
                      />
                    ) : (
                      <span className="launch-hint">
                        捕获当前系统播放音频，悬浮窗实时展示
                      </span>
                    )}
                    <button
                      className="primary"
                      disabled={
                        busy ||
                        !ready ||
                        failed("settings") ||
                        failed(
                          settings.provider === "openai"
                            ? "openaiKey"
                            : "sonioxKey",
                        ) ||
                        (!desktop && Boolean(keys[settings.provider]))
                      }
                      aria-describedby="session-action-help"
                      onClick={() =>
                        active
                          ? nav("session")
                          : keys[settings.provider]
                            ? setConsent(true)
                            : nav("settings")
                      }
                    >
                      {active ? (
                        "查看当前会话"
                      ) : keys[settings.provider] ? (
                        <>
                          <Play size={14} />
                          {mode === "subtitle" ? "开始字幕" : "开始会议"}
                        </>
                      ) : (
                        "配置 API Key"
                      )}
                    </button>
                    <small id="session-action-help" role="status">
                      {failed("settings")
                        ? "配置加载失败，请重启应用。"
                        : failed(
                              settings.provider === "openai"
                                ? "openaiKey"
                                : "sonioxKey",
                            )
                          ? "密钥状态加载失败，请重启应用。"
                          : !ready
                            ? "正在加载…"
                            : busy
                              ? "正在连接…"
                              : !desktop
                                ? "请在桌面客户端中启动。"
                                : ""}
                    </small>
                  </section>
                  {records.length > 0 && (
                    <section className="home-recent">
                      <div className="heading-row">
                        <h2>最近记录</h2>
                        <button
                          className="ghost"
                          onClick={() => nav("records")}
                        >
                          查看全部
                        </button>
                      </div>
                      {failed("records") ? (
                        <p role="alert">记录加载失败，请重启应用。</p>
                      ) : (
                        <RecordList
                          records={records.slice(0, 3)}
                          open={openRecord}
                          onDelete={requestDeleteRecord}
                          onStart={() => {
                            setMode("meeting");
                            nav("home");
                          }}
                        />
                      )}
                    </section>
                  )}
                  {!knowledge && (
                    <section className="native-start native-knowledge-start">
                      <div>
                        <h3>准备你的领域知识</h3>
                        <p>让专业术语和背景资料参与翻译。</p>
                      </div>
                      <button onClick={() => nav("knowledge")}>
                        建立知识库 →
                      </button>
                    </section>
                  )}
                </>
              )}
              {page === "session" && (
                <LiveSession
                  key={captions.sessionId}
                  captions={captions}
                  mode={mode}
                  status={status.state}
                  topic={mode === "meeting" ? meetingTopic : ""}
                  targetLanguage={settings.targetLanguage}
                  summaryEnabled={settings.liveMeetingSummary}
                  summary={liveSummary}
                  usage={usage}
                  busy={busy}
                  onPause={() => void pauseMeeting()}
                  onStop={() => void stop()}
                  onOverlay={() => void overlay().catch(fail)}
                  onSettings={() => nav("settings")}
                />
              )}
              {page === "records" && (
                <>
                  <div className="heading-row">
                    <h1>记录</h1>
                    <input
                      type="search"
                      aria-label="搜索会议记录"
                      placeholder="搜索记录"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  {failed("records") ? (
                    <p role="alert">记录加载失败，请重新启动应用重试。</p>
                  ) : (
                    <RecordList
                      records={records.filter((r) =>
                        r.title.toLowerCase().includes(query.toLowerCase()),
                      )}
                      open={openRecord}
                      onDelete={requestDeleteRecord}
                      onStart={() => {
                        setMode("meeting");
                        nav("home");
                      }}
                    />
                  )}
                </>
              )}

              {page === "usage" &&
                (failed("usage") || failed("knowledgeUsage") ? (
                  <p role="alert">用量数据加载失败，请重新启动应用重试。</p>
                ) : (
                  <UsageView
                    records={[
                      ...usageEntries.map((u) => ({
                        id: u.id,
                        title:
                          records.find((r) => r.id === u.recordId)?.title ||
                          (u.mode === "subtitle" ? "字幕翻译" : "会议翻译"),
                        createdAt: u.createdAt,
                        durationMs: u.usage.audio_ms,
                        usage: u.usage,
                      })),
                      ...knowledgeUsage.map((k) => ({
                        id: "knowledge-" + k.id,
                        title: "知识准备 · " + k.domain,
                        createdAt: k.createdAt,
                        durationMs: 0,
                        knowledge: k.usage,
                      })),
                    ].sort(
                      (a, b) =>
                        Date.parse(b.createdAt) - Date.parse(a.createdAt),
                    )}
                  />
                ))}
              {page === "settings" && (
                <>
                  <h1>设置</h1>
                  {failed("settings") ? (
                    <p role="alert">配置加载失败，请重新启动应用重试。</p>
                  ) : (
                    <ProductSettings
                      settings={settings}
                      setSettings={setSettings}
                      keys={keys}
                      onKeys={setKeys}
                      active={active}
                      compositorManagesCaptions={compositorManagesCaptions}
                      preview={() => void overlay().catch(fail)}
                      fail={fail}
                    />
                  )}
                </>
              )}
            </>
          )}
          {ready && (
            <div hidden={page !== "knowledge" || Boolean(record)}>
              {failed("libraries") || failed("settings") ? (
                <p role="alert">知识空间数据加载失败，请重新启动应用重试。</p>
              ) : (
                <ProductKnowledge
                  key={selectedLibrary?.id ?? "empty"}
                  libraries={libraries}
                  libraryId={selectedLibrary?.id}
                  onSelectLibrary={setLibraryId}
                  onToggleLibrary={(id, enabled) =>
                    void toggleLibrary(id, enabled)
                  }
                  cache={knowledge}
                  onCache={setKnowledge}
                  hasKey={Boolean(keys.openai)}
                  active={active}
                  fail={fail}
                  onGenerating={setGenerating}
                  openSettings={() => nav("settings")}
                  learned={learned}
                  settings={settings}
                  onSettings={setSettings}
                />
              )}
            </div>
          )}
        </main>
      </div>
      {deleteRecord && (
        <Dialog
          title="删除会议记录"
          close={() => {
            if (!deletingRecord) setDeleteRecord(null);
          }}
        >
          <p>确定删除「{deleteRecord.title}」吗？删除后无法恢复。</p>
          <div className="dialog-actions">
            <button
              disabled={deletingRecord}
              onClick={() => setDeleteRecord(null)}
            >
              取消
            </button>
            <button
              className="record-delete"
              disabled={deletingRecord}
              onClick={() => void confirmDeleteRecord()}
            >
              {deletingRecord ? "正在删除…" : "删除记录"}
            </button>
          </div>
        </Dialog>
      )}
      {consent && (
        <Dialog
          title={mode === "meeting" ? "开始会议翻译" : "开始字幕翻译"}
          close={() => setConsent(false)}
        >
          <p>
            {mode === "meeting" && settings.meetingMicrophone
              ? `将采集系统音频与麦克风并发送至 ${providerLabel}，结束后自动保存录音与纪要。`
              : mode === "meeting"
                ? `将采集系统音频并发送至 ${providerLabel}，结束后自动保存录音与纪要。`
                : `将采集系统音频并发送至 ${providerLabel} 进行实时翻译，结束后不保存记录。`}
          </p>
          {mode === "meeting" && (
            <label className="edit-label">
              会议主题（可选）
              <input
                maxLength={160}
                value={meetingTopic}
                onChange={(e) => setMeetingTopic(e.target.value)}
                placeholder="例如 Clang 前端、AST 与语义分析"
              />
            </label>
          )}
          <div className="dialog-actions">
            <button onClick={() => setConsent(false)}>取消</button>
            <button className="primary" onClick={() => void start()}>
              {mode === "meeting" ? "开始会议" : "开始字幕"}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
