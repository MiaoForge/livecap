import { useEffect, useRef, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { PhysicalPosition } from "@tauri-apps/api/dpi";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { currentMonitor } from "@tauri-apps/api/window";
import { Captions as CaptionsIcon, Play, UsersRound } from "lucide-react";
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
  const [onboardStep, setOnboardStep] = useState(0);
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
  if (ready && desktop && !failed("settings") && !settings.onboardingComplete)
    return (
      <div className="product-onboarding">
        <header>
          <span className="brand">
            <span className="brand-icon">
              <i />
              <i />
              <i />
              <i />
            </span>
            livecap
          </span>
          <div className="onboard-dots">
            {[0, 1, 2, 3].map((i) => (
              <i key={i} className={i <= onboardStep ? "active" : ""} />
            ))}
          </div>
          <button
            className="ghost"
            disabled={generating}
            onClick={() => void finishOnboarding()}
          >
            稍后配置
          </button>
        </header>
        <main>
          {onboardStep === 0 ? (
            <div className="onboard-welcome">
              <div className="onboard-wave">
                <i />
                <i />
                <i />
                <i />
                <i />
              </div>
              <span className="eyebrow">WELCOME TO LIVECAP</span>
              <h1>
                听懂每一句，
                <br />
                专注你关心的内容。
              </h1>
              <p>
                从一段视频，到一场会议。
                <br />
                用实时字幕理解，用会议记录回顾。
              </p>
              <button className="primary" onClick={() => setOnboardStep(1)}>
                开始配置 →
              </button>
            </div>
          ) : onboardStep === 1 ? (
            <>
              <div className="onboard-heading">
                <small>01 / 连接服务</small>
                <h1>连接你的翻译服务</h1>
                <p>使用自己的 API Key，密钥安全保存在本机。</p>
              </div>
              <ProductSettings
                initialTab="connection"
                settings={settings}
                setSettings={setSettings}
                keys={keys}
                onKeys={setKeys}
                active={false}
                compositorManagesCaptions={compositorManagesCaptions}
                preview={() => void overlay().catch(fail)}
                fail={fail}
              />
            </>
          ) : onboardStep === 2 ? (
            <ProductKnowledge
              key={selectedLibrary?.id ?? "empty"}
              libraries={libraries}
              libraryId={selectedLibrary?.id}
              onSelectLibrary={setLibraryId}
              onToggleLibrary={(id, enabled) => void toggleLibrary(id, enabled)}
              cache={knowledge}
              onCache={setKnowledge}
              hasKey={Boolean(keys.openai)}
              active={false}
              fail={fail}
              onGenerating={setGenerating}
              openSettings={() => setOnboardStep(1)}
              learned={learned}
              settings={settings}
              onSettings={setSettings}
            />
          ) : (
            <div className="onboard-ready">
              <div className="onboard-ready-icon">✓</div>
              <h1>准备好了</h1>
              <p>
                {keys[settings.provider]
                  ? "翻译服务已配置"
                  : "你可以随时在设置中连接服务"}
                {knowledge ? " · 领域知识已就绪" : ""}
              </p>
              <div className="native-mode-picker">
                <button
                  className={mode === "subtitle" ? "selected" : ""}
                  aria-pressed={mode === "subtitle"}
                  onClick={() => setMode("subtitle")}
                >
                  <h2>字幕翻译</h2>
                  <p>视频与电影，轻松听懂</p>
                  <small>不保存音频和文字</small>
                </button>
                <button
                  className={mode === "meeting" ? "selected" : ""}
                  aria-pressed={mode === "meeting"}
                  onClick={() => setMode("meeting")}
                >
                  <h2>会议翻译</h2>
                  <p>讨论与协作，完整回顾</p>
                  <small>自动保存录音与记录</small>
                </button>
              </div>
              <button
                className="primary"
                onClick={() => void finishOnboarding()}
              >
                进入工作空间 →
              </button>
            </div>
          )}
          {onboardStep > 0 && onboardStep < 3 && (
            <div className="onboard-navigation">
              <button
                className="ghost"
                disabled={generating}
                onClick={() => setOnboardStep(onboardStep - 1)}
              >
                ← 返回
              </button>
              <button
                className="primary"
                disabled={
                  generating || (onboardStep === 1 && !keys[settings.provider])
                }
                onClick={() => setOnboardStep(onboardStep + 1)}
              >
                {onboardStep === 2 && !knowledge ? "稍后准备知识库" : "继续 →"}
              </button>
            </div>
          )}
        </main>
      </div>
    );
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
          livecap
        </a>
        <div className="workspace">
          <span className="avatar">L</span>
          <span>
            我的工作空间<small>本地空间</small>
          </span>
        </div>
        <div className="nav-label">工作空间</div>
        <WorkspaceNavigation
          page={page}
          active={active}
          generating={generating}
          recordCount={records.length}
          onNavigate={nav}
        />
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
                  <h1>听懂，然后留下收获。</h1>
                  <p className="subtitle">
                    播放会议或视频，实时查看字幕。按场景选择字幕翻译或会议翻译。
                  </p>
                  <div className="native-mode-picker">
                    <button
                      disabled={active}
                      className={mode === "subtitle" ? "selected" : ""}
                      aria-pressed={mode === "subtitle"}
                      onClick={() => setMode("subtitle")}
                    >
                      <span className="mode-icon">
                        <CaptionsIcon />
                      </span>
                      <h2>字幕翻译</h2>
                      <p>看电影、视频和直播</p>
                      <small>实时双语字幕 · 不保存音频和文字</small>
                    </button>
                    <button
                      disabled={active}
                      className={mode === "meeting" ? "selected" : ""}
                      aria-pressed={mode === "meeting"}
                      onClick={() => setMode("meeting")}
                    >
                      <span className="mode-icon">
                        <UsersRound />
                      </span>
                      <h2>会议翻译</h2>
                      <p>会议、访谈和讨论</p>
                      <small>实时字幕 · 自动录音 · 纪要与回顾</small>
                    </button>
                  </div>
                  <section className="native-start">
                    <div>
                      <h2>
                        {mode === "subtitle"
                          ? "字幕翻译 · 系统音频"
                          : "会议翻译"}
                      </h2>
                      <p>
                        自动识别 → {languageName(settings.targetLanguage)} ·{" "}
                        {settings.provider === "openai" ? "OpenAI" : "Soniox"}
                      </p>
                    </div>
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
                          <Play />
                          {mode === "subtitle" ? "开始字幕" : "开始会议"}
                        </>
                      ) : (
                        "配置 API Key"
                      )}
                    </button>
                    <small id="session-action-help" role="status">
                      {failed("settings")
                        ? "配置加载失败，请重新启动应用重试。"
                        : failed(
                              settings.provider === "openai"
                                ? "openaiKey"
                                : "sonioxKey",
                            )
                          ? "凭据状态加载失败，请重新启动应用重试。"
                          : !ready
                            ? "正在读取本地配置…"
                            : busy
                              ? "正在处理会话，请稍候…"
                              : !desktop
                                ? "录音和实时字幕需在桌面客户端中使用。"
                                : ""}
                    </small>
                  </section>
                  {mode === "meeting" && (
                    <>
                      <div className="heading-row">
                        <h2>最近会议</h2>
                        <button
                          className="ghost"
                          onClick={() => nav("records")}
                        >
                          查看全部 →
                        </button>
                      </div>
                      {failed("records") ? (
                        <p role="alert">记录加载失败，请重新启动应用重试。</p>
                      ) : (
                        <RecordList
                          records={records.slice(0, 5)}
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
          <p>
            确定删除「{deleteRecord.title}
            」吗？录音、原文、译文和纪要将永久删除，无法恢复。用量统计会保留。
          </p>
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
              ? "系统声音和麦克风声音会发送至"
              : "当前播放设备的声音会发送至"}{" "}
            {settings.provider === "openai"
              ? "OpenAI，转录文字由 Luna 翻译"
              : "Soniox"}
            。
            {mode === "meeting"
              ? "录音和字幕将自动保存到本机。"
              : "本次不保存音频和文字。"}
          </p>
          <p>
            {mode === "meeting" ? "请确保会议参与者知悉录音。" : ""}
            {mode === "meeting" &&
            (settings.provider === "openai" || keys.openai)
              ? ` 归档后，原文将发送给 OpenAI 生成${settings.autoGenerateMeetingNotes ? "标题、纪要和关键时间线" : "标题和关键时间线"}，会产生模型费用。`
              : ""}
            {mode === "meeting" &&
            settings.autoLearnMeetingTerms &&
            settings.provider === "openai" &&
            settings.targetLanguage === "zh"
              ? " 会后会自动查证并补充术语。"
              : ""}
            {mode === "meeting" &&
            settings.liveMeetingSummary &&
            (settings.provider === "openai" || keys.openai)
              ? " 会中已确认的原文还会定期发送给 OpenAI，自动更新图文摘要，产生额外费用。"
              : ""}
            采集包含同设备上的通知与其他声音。
            {mode === "meeting" &&
              settings.meetingMicrophone &&
              "为减少扬声器声音被麦克风重复拾取，建议佩戴耳机。"}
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
              <small>用来优先选取本场会议的专业热词。</small>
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
