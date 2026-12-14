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
  LiveSummary,
  RecordDetail,
  RecordSummary,
  Settings,
  Usage,
} from "../../api/client";
import { applyCaptionFrame, createCaptionState } from "../../domain/captions";
import type { TranscriptFrame } from "../../domain/captions";
import {
  loadStartupResources,
  type StartupResource,
} from "../../domain/startup";
import { sessionConsent } from "../../domain/sessionConsent";
import { useHashNavigation } from "../../hooks/useHashNavigation";
import { formatError, isActiveSessionStatus } from "../../lib/format";
import { Dialog } from "../../components/Dialog";
import { LiveSession } from "../../components/LiveSession";
import { useNotify } from "../../components/Notifications";
import { WorkspaceNavigation } from "../../components/WorkspaceNavigation";
import {
  getCaptionWindowPlacement,
  captionSnapshot,
  type CaptionSnapshot,
  type SessionStatus,
} from "../captions/CaptionWindow";
import { ProductKnowledge } from "../knowledge/ProductKnowledge";
import type { LearnedTerm } from "../knowledge/ProductKnowledge";
import { RecordList, defaultArchive } from "../records/RecordList";
import type { LeaveRecord } from "../records/useRecordDraft";
import { RecordView, type SummaryStatus } from "../records/RecordView";
import { ProductSettings, languageName } from "../settings/ProductSettings";
import { Onboarding } from "./Onboarding";
import { useWorkspaceData } from "./useWorkspaceData";
import { UsageDashboard } from "../usage/UsageView";

export function Workspace() {
  const notify = useNotify();
  const [mode, setMode] = useState<"subtitle" | "meeting">("subtitle");
  const overlayPlaced = useRef(false);
  const [compositorManagesCaptions, setCompositorManagesCaptions] =
    useState(false);
  const running = useRef<{ id: string; mode: typeof mode } | null>(null);
  const [learned, setLearned] = useState<LearnedTerm[]>([]);
  const [meetingTopic, setMeetingTopic] = useState("");
  const recordRequest = useRef(0);
  const [settingsTab, setSettingsTab] = useState("general");
  const leaveGuard = useRef<LeaveRecord | null>(null);
  function leaveRecord(next: () => void) {
    if (leaveGuard.current) leaveGuard.current(next);
    else next();
  }
  const { page, navigate: setPage } = useHashNavigation(() => {
    leaveRecord(() => {
      recordRequest.current += 1;
      setRecord(null);
      setArchiveView(defaultArchive);
    });
  });
  const [settings, setSettings] = useState(defaults),
    [keys, setKeys] = useState<Partial<Record<Settings["provider"], boolean>>>(
      {},
    );
  const [status, setStatus] = useState<SessionStatus>({ state: "idle" }),
    [captions, setCaptions] = useState(createCaptionState),
    [usage, setUsage] = useState<Usage | null>(null),
    [record, setRecord] = useState<RecordDetail | null>(null);
  const {
    archive,
    usage: history,
    removeRecord,
  } = useWorkspaceData(page === "usage" && !record);
  const records = archive.data ?? [];
  const [recovery, setRecovery] = useState("");
  const [recovering, setRecovering] = useState(false);
  const checkingStorage = useRef(false);
  async function recover(manual = false) {
    if (checkingStorage.current) return;
    checkingStorage.current = true;
    setRecovering(true);
    try {
      const { recovered, failed, deletions } = await api<{
        recovered: number;
        failed: number;
        deletions: number;
      }>("recover_meetings");
      const message = [
        recovered && `已恢复 ${recovered} 场会议，请在记录中查看。`,
        failed && `${failed} 项恢复检查失败，原文件已保留。`,
        deletions && `${deletions} 个录音文件尚未删除。`,
      ]
        .filter(Boolean)
        .join("");
      setRecovery(message);
      if (message || manual)
        notify(
          message || "检查完成，没有待处理的会议。",
          failed || deletions ? "warning" : "info",
        );
      archive.invalidate();
    } catch (error) {
      setRecovery(formatError(error));
      fail(error);
    } finally {
      setRecovering(false);
      checkingStorage.current = false;
    }
  }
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
    [archiveView, setArchiveView] = useState(defaultArchive);
  const snapshotRef = useRef<CaptionSnapshot | null>(null);
  useEffect(() => {
    const snapshot = captionSnapshot(captions, status, settings, mode);
    snapshotRef.current = snapshot;
    if (desktop) void emit("livecap-caption-state", snapshot).catch(fail);
  }, [captions, status, settings, mode]);
  const active = isActiveSessionStatus(status.state);
  const [liveSummary, setLiveSummary] = useState<LiveSummary | null>(null);
  const [deleteRecord, setDeleteRecord] = useState<RecordSummary | null>(null);
  const [deletingRecord, setDeletingRecord] = useState(false);
  function requestDeleteRecord(item: RecordSummary) {
    setDeleteRecord(item);
  }
  const detailRequest = useRef(0);
  const openRecordId = useRef<number | null>(null);
  useEffect(() => {
    openRecordId.current = record?.id ?? null;
    detailRequest.current++;
  }, [record?.id]);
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
  const setKnowledge = (next: Knowledge) => refreshLibraries(next).catch(fail);
  async function toggleLibrary(id: string, enabled: boolean) {
    try {
      await api("set_knowledge_enabled", { libraryId: id, enabled });
      await refreshLibraries();
    } catch (error) {
      fail(error);
    }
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
        if (["idle", "error"].includes(e.payload.state)) {
          if (running.current?.mode === "subtitle") {
            setCaptions(createCaptionState());
            setLearned([]);
          }
          running.current = null;
        }
        if (e.payload.message) notify(e.payload.message);
      }),
      listen<TranscriptFrame>("transcript", (e) =>
        setCaptions((c) => applyCaptionFrame(c, e.payload)),
      ),
      listen<Usage>("session-usage", (e) => {
        if (e.payload.session_id === snapshotRef.current?.sessionId)
          setUsage(e.payload);
      }),
      listen<LiveSummary>("session-summary", (e) => {
        if (e.payload.sessionId === snapshotRef.current?.sessionId)
          setLiveSummary(e.payload);
      }),
      listen<{ session_id: string; candidates: LearnedTerm[] }>(
        "session-terms",
        ({ payload }) => {
          if (running.current?.id === payload.session_id)
            setLearned(payload.candidates);
        },
      ),
      listen<string>("session-warning", (e) => notify(e.payload, "warning")),
      listen<string>("translation-warning", (e) =>
        notify(e.payload, "warning"),
      ),
      listen<{ id: number }>("records-updated", (event) => {
        archive.invalidate();
        const id = event.payload.id;
        if (openRecordId.current !== id) return;
        const request = ++detailRequest.current;
        void api<RecordDetail>("get_record", { id })
          .then((next) => {
            if (request !== detailRequest.current) return;
            setRecord((current) => (current?.id === id ? next : current));
          })
          .catch((error) => {
            if (request === detailRequest.current) fail(error);
          });
      }),
      listen<SummaryStatus & { id: number }>(
        "record-summary-status",
        (event) => {
          const { id, ...summary } = event.payload;
          archive.invalidate();
          setSummaryStatus((current) => ({ ...current, [id]: summary }));
        },
      ),
      listen("meeting-close-pending", () =>
        notify(
          "正在完成会后整理，完成后自动退出。再次关闭将跳过等待，已发出的请求可能计费。",
          "warning",
        ),
      ),
      listen("usage-updated", history.invalidate),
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
    void recover();
    void loadStartupResources({
      settings: () => api<Settings>("load_settings"),
      openaiKey: () => api<boolean>("has_api_key", { provider: "openai" }),
      sonioxKey: () => api<boolean>("has_api_key", { provider: "soniox" }),
      libraries: () => api<KnowledgeLibrary[]>("list_knowledge_libraries"),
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
    if (running.current || busy || active) return;
    setConsent(false);
    setBusy(true);
    const next = createCaptionState();
    running.current = { id: next.sessionId, mode };
    setLearned([]);
    setCaptions(next);
    setUsage(null);
    setLiveSummary(null);
    try {
      await api("save_settings", { settings });
      await api("start_session", {
        consent: true,
        permissions: disclosure.permissions,
        provider: settings.provider,
        sessionId: next.sessionId,
        mode,
        meetingTopic: mode === "meeting" ? meetingTopic.trim() : undefined,
      });
      if (running.current?.id === next.sessionId) {
        setPage("session");
        await overlay().catch(fail);
      }
    } catch (e) {
      if (running.current?.id === next.sessionId) running.current = null;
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
      const pending = await api<boolean>("delete_record", {
        id: deleteRecord.id,
      });
      if (pending) {
        const message = "记录已删除，录音文件待清理。可在知识与存储中重试。";
        setRecovery(message);
        notify(message, "warning");
      }
      removeRecord(deleteRecord.id);
      setRecord((current) =>
        current?.id === deleteRecord.id ? null : current,
      );
      setDeleteRecord(null);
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

  const nav = (p: string, tab = "general") =>
    leaveRecord(() => {
      setSettingsTab(tab);
      recordRequest.current += 1;
      setPage(p);
      setRecord(null);
      setArchiveView(defaultArchive);
    });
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
  const prepareMeeting =
    active || busy
      ? undefined
      : () => {
          if (running.current) return;
          setMode("meeting");
          nav("home");
        };
  const archiveError = archive.failed && (
    <p role="alert">
      记录加载失败。{archive.data && "当前显示上次加载的记录。"}
      <button className="ghost" onClick={archive.invalidate}>
        重试
      </button>
    </p>
  );
  const providerLabel = settings.provider === "openai" ? "OpenAI" : "Soniox";
  const disclosure = sessionConsent(settings, mode, Boolean(keys.openai));
  const providerConfigured = Boolean(keys[settings.provider]);
  const connectionLabel = providerConfigured
    ? `${providerLabel} 已配置`
    : "未配置服务";
  return (
    <>
      <aside className="sidebar">
        <a
          className="brand"
          aria-label="Livecap 首页"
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
          <span className="brand-name">Livecap</span>
        </a>
        <WorkspaceNavigation
          page={page}
          active={active}
          generating={generating}
          recordCount={records.length}
          onNavigate={nav}
        />
        <div className="sidebar-status" title={connectionLabel}>
          <i className={providerConfigured ? "connected" : ""} />
          <span>{connectionLabel}</span>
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
              nativePlayback={import.meta.env.LIVECAP_LINUX}
              summaryStatus={summaryStatus[record.id]}
              record={record}
              leaveGuard={leaveGuard}
              onBack={() => nav("records")}
              onDelete={() => requestDeleteRecord(record)}
              onChange={(r) => {
                if (openRecordId.current === r.id) detailRequest.current++;
                setRecord((current) => (current?.id === r.id ? r : current));
                archive.invalidate();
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
                      onClick={() => nav("settings", "language")}
                    >
                      自动识别 → {languageName(settings.targetLanguage)} ·{" "}
                      {providerLabel}
                    </button>
                  </header>
                  <div className="native-mode-picker">
                    <button
                      disabled={active || busy}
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
                      <p>观看视频或直播时，悬浮显示双语字幕</p>
                    </button>
                    <button
                      disabled={active || busy}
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
                      <p>录音并双语转录，会后可整理纪要和时间线</p>
                    </button>
                  </div>
                  <section className="native-start">
                    <span className="launch-mode-pill">
                      当前：{mode === "subtitle" ? "字幕翻译" : "会议翻译"}
                    </span>
                    {mode === "meeting" ? (
                      <input
                        className="launch-topic-input"
                        aria-label="会议主题或关键词"
                        maxLength={160}
                        value={meetingTopic}
                        disabled={active || busy}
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
                            : nav("settings", "connection")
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
                  {(records.length > 0 || archive.failed) && (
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
                      {archiveError}
                      {records.length > 0 && (
                        <RecordList
                          records={records.slice(0, 3)}
                          open={openRecord}
                          onDelete={requestDeleteRecord}
                          onStart={prepareMeeting}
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
                  summaryEnabled={disclosure.permissions.live}
                  summary={liveSummary}
                  usage={usage}
                  busy={busy}
                  onPause={() => void pauseMeeting()}
                  onStop={() => void stop()}
                  onOverlay={() => void overlay().catch(fail)}
                  onSettings={() => nav("settings", "connection")}
                />
              )}
              {page === "records" && (
                <>
                  <h1>记录</h1>
                  {archiveError}
                  {desktop && !archive.data && !archive.failed && (
                    <p role="status">正在读取会议记录…</p>
                  )}
                  {(!desktop || archive.data) && (
                    <RecordList
                      records={records}
                      search={{ view: archiveView, change: setArchiveView }}
                      open={openRecord}
                      onDelete={requestDeleteRecord}
                      onStart={prepareMeeting}
                    />
                  )}
                </>
              )}

              {page === "usage" && (
                <>
                  {history.failed && (
                    <p role="alert">
                      用量加载失败。{history.data && "当前显示上次加载的数据。"}
                      <button className="ghost" onClick={history.invalidate}>
                        重试
                      </button>
                    </p>
                  )}
                  {desktop && !history.data && !history.failed && (
                    <p role="status">正在读取用量…</p>
                  )}
                  {(!desktop || history.data) && (
                    <UsageDashboard
                      sessions={history.data?.sessions ?? []}
                      knowledge={history.data?.knowledge ?? []}
                      records={records}
                    />
                  )}
                </>
              )}
              {page === "settings" && (
                <>
                  <h1>设置</h1>
                  {failed("settings") ? (
                    <p role="alert">配置加载失败，请重新启动应用重试。</p>
                  ) : (
                    <ProductSettings
                      recovery={recovery}
                      recovering={recovering}
                      onRecover={() => void recover(true)}
                      initialTab={settingsTab}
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
                  openSettings={() => nav("settings", "connection")}
                  learned={learned}
                  captions={page === "knowledge" ? captions : undefined}
                  dismiss={async (term) => {
                    await api("dismiss_learned_term", {
                      sessionId: captions.sessionId,
                      term,
                    });
                    setLearned((old) => old.filter((t) => t.term !== term));
                  }}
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
          <p>{disclosure.notice}</p>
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
