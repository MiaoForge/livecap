import { Dialog } from "../../components/Dialog";
import { downloadBlob } from "../../lib/format";
import type { CaptionState } from "../../domain/captions";
import { additions, conflicts, stale, hitCount } from "./vocabulary";
import { TermEditor } from "./TermEditor";
import { ErrorNotice } from "../../components/Notifications";
import { useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { ChevronRight } from "lucide-react";
import { api, desktop, date, money } from "../../api/client";
import type {
  Knowledge,
  KnowledgeLibrary,
  KnowledgeProgress,
  Settings,
} from "../../api/client";
import { GenerationProgress, ActivityLog } from "./GenerationProgress";
import { countAreas, filterTerms, hasChineseHeadword } from "./termBrowser";
import {
  finishTrace,
  startTrace,
  recordProgress,
  stageNames,
} from "./generationTrace";
import { domains } from "./focusTopics";
import { focusSelection } from "./focusSelection";
import { selectedResearchArea, venuesFor } from "./researchAreas";

export type LearnedTerm = {
  term: string;
  occurrences: number;
  active: boolean;
};
const termOrder = new Intl.Collator("en", { sensitivity: "base" });
const termsPerPage = 40;
const initialProgress: KnowledgeProgress = {
  stage: "planning",
  area: null,
  completed: 0,
  total: 1,
};
export function ProductKnowledge({
  cache,
  libraries = [],
  libraryId,
  onSelectLibrary,
  onToggleLibrary,
  onCache,
  hasKey,
  active,
  fail,
  onGenerating,
  openSettings,
  learned,
  captions,
  dismiss,
  settings,
  onSettings,
}: {
  cache: Knowledge | null;
  libraries?: KnowledgeLibrary[];
  libraryId?: string;
  onSelectLibrary?: (id: string) => void;
  onToggleLibrary?: (id: string, enabled: boolean) => void;
  onCache: (k: Knowledge) => void | Promise<void>;
  hasKey: boolean;
  active: boolean;
  fail: (e: unknown) => void;
  onGenerating: (b: boolean) => void;
  openSettings: () => void;
  learned: LearnedTerm[];
  captions?: CaptionState;
  dismiss?: (term: string) => Promise<void>;
  settings: Settings;
  onSettings: (s: Settings) => void;
}) {
  const [pending, setPending] = useState<string[] | null>(null);
  const [now] = useState(Date.now);
  const ambiguous = useMemo(
    () =>
      conflicts(
        libraries
          .filter((l) => l.cache.enabled)
          .flatMap((l) => l.cache.entries),
      ),
    [libraries],
  );
  const sources = useMemo(
    () =>
      captions?.confirmed
        .filter((s) => s.lane === "original")
        .map((s) => s.text) ?? [],
    [captions?.confirmed],
  );
  const [tab, setTab] = useState("library"),
    [preparing, setPreparing] = useState(!cache),
    [domain, setDomain] = useState(cache?.domain ?? "编程"),
    [drafts, setDrafts] = useState<Record<string, string>>(() =>
      cache ? { [cache.domain]: cache.focus } : {},
    ),
    [query, setQuery] = useState(""),
    [selected, setSelected] = useState<string | null>(null),
    [areaFilter, setAreaFilter] = useState<string | null>(null),
    [checkNames, setCheckNames] = useState(false),
    [reviewing, setReviewing] = useState(false),
    [generating, setGenerating] = useState(false),
    [cancelling, setCancelling] = useState(false),
    [working, setWorking] = useState(false);
  const [showTerms, setShowTerms] = useState(false),
    [termPage, setTermPage] = useState(0);
  const [generationModel, setGenerationModel] = useState(
    settings.knowledgeModel,
  );
  const [trace, setTrace] = useState(() => startTrace(initialProgress, 0));
  const hasCache = Boolean(cache);
  useEffect(() => {
    if (hasCache) setPreparing(false);
  }, [hasCache]);
  const [result, setResult] = useState<{
    message: string;
    cancelled: boolean;
  } | null>(null);
  const draft = drafts[domain] ?? "";
  const { current, choices, focus, toggle, setVenue } = focusSelection(
    domain,
    draft,
  );
  const setFocus = (value: string) =>
    setDrafts((previous) => ({ ...previous, [domain]: value }));
  const research = domain === "科研";
  const overLimit = Array.from(focus).length > 600;
  const invalidFocus = overLimit || (domain === "自定义" && !focus);
  const broadLlvm =
    domain === "编程" && focus.trim().toLowerCase() === "llvm / clang";
  const ordered = useMemo(
    () =>
      showTerms
        ? [...(cache?.entries ?? [])].sort((a, b) =>
            termOrder.compare(a.term, b.term),
          )
        : [],
    [cache, showTerms],
  );
  const areas = useMemo(() => countAreas(cache?.entries ?? []), [cache]);
  const nameCount = useMemo(
    () => cache?.entries.filter(hasChineseHeadword).length ?? 0,
    [cache],
  );
  const saved = trace.saved;
  const showLog =
    saved &&
    cache &&
    saved.domain === cache.domain &&
    saved.focus === cache.focus &&
    saved.updatedAt === cache.updatedAt;
  const missing = showLog ? trace.areas.filter((name) => !areas.has(name)) : [];
  const matches = useMemo(() => {
    const results = filterTerms(ordered, null, query);
    return checkNames && nameCount
      ? results.filter(hasChineseHeadword)
      : results;
  }, [ordered, query, checkNames, nameCount]);
  const matchingAreas = useMemo(() => countAreas(matches), [matches]);
  const filtered = useMemo(
    () => filterTerms(matches, areaFilter, ""),
    [matches, areaFilter],
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / termsPerPage));
  const pageIndex = Math.min(termPage, pageCount - 1);
  const pageStart = pageIndex * termsPerPage;
  const visibleTerms = filtered.slice(pageStart, pageStart + termsPerPage);
  const entry = visibleTerms.find((item) => item.term === selected);
  function openTermList(area: string | null, reviewNames = false) {
    setCheckNames(reviewNames);
    setAreaFilter(area);
    setQuery("");
    setSelected(null);
    setTermPage(0);
    setShowTerms(true);
  }
  async function generate() {
    if (generating || !desktop || invalidFocus) return;
    let latestProgress = initialProgress;
    let unlisten: (() => void) | undefined;
    setResult(null);
    setReviewing(false);
    setGenerationModel(settings.knowledgeModel);
    setTrace(startTrace(initialProgress, Date.now()));
    setCancelling(false);
    setGenerating(true);
    onGenerating(true);
    try {
      unlisten = await listen<KnowledgeProgress>(
        "knowledge-progress",
        ({ payload }) => {
          latestProgress = payload;
          const time = Date.now();
          setTrace((old) => recordProgress(old, payload, time));
        },
      );
      const next = await api<Knowledge>("generate_knowledge", {
        request: { domain, focus, sourceUrls: [] },
        consent: true,
      });
      const finished = Date.now();
      setTrace((old) => finishTrace(old, next, finished));
      await onCache(next);
      setReviewing(true);
      setShowTerms(false);
      setTab("library");
      setPreparing(false);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      const cancelled = message.startsWith("知识缓存生成已取消");
      const stage = stageNames[latestProgress.stage];
      const area = latestProgress.area ? `（${latestProgress.area}）` : "";
      setResult({
        message:
          cancelled || !unlisten
            ? message
            : `最后进度：${stage}${area}。${message}`,
        cancelled,
      });
    } finally {
      unlisten?.();
      setCancelling(false);
      setGenerating(false);
      onGenerating(false);
    }
  }
  async function readTerms(file: File) {
    try {
      if (file.size > 128 * 1024) throw new Error("词表文件不能超过 128 KB。");
      setPending(
        additions(
          settings.terms,
          await file.text(),
          file.name.toLowerCase().endsWith(".json"),
        ),
      );
    } catch (error) {
      fail(error);
    }
  }
  async function saveTerms(terms: string[]) {
    setWorking(true);
    try {
      const next = {
        ...settings,
        terms,
      };
      await api("save_settings", { settings: next });
      onSettings(next);
      setPending(null);
    } catch (e) {
      fail(e);
    } finally {
      setWorking(false);
    }
  }
  if (generating || (reviewing && showLog && cache)) {
    return (
      <>
        <div className="heading-row">
          <h1>知识空间</h1>
          {!generating && (
            <button className="ghost" onClick={() => setReviewing(false)}>
              返回知识库
            </button>
          )}
        </div>
        {active && (
          <p className="knowledge-session-notice" role="status">
            会议进行中，新准备的知识库将在下次会话生效。
          </p>
        )}
        <GenerationProgress
          domain={domain}
          focus={focus}
          model={generationModel}
          trace={trace}
          cancelling={cancelling}
          openTerms={
            showLog
              ? (area) => {
                  setReviewing(false);
                  openTermList(area);
                }
              : undefined
          }
          cancel={() => {
            setCancelling(true);
            void api("cancel_knowledge").catch((error) => {
              setCancelling(false);
              fail(error);
            });
          }}
        />

        {!generating && cache && (
          <>
            {missing.length > 0 && (
              <p className="knowledge-session-notice" role="status">
                本次保存后，以下子主题没有独立词条：{missing.join("、")}
              </p>
            )}
            <div className="research-row research-result">
              <span>
                {cache.sources.length} 个资料来源 · 预估费用{" "}
                {money(cache.usage.estimatedUsd)}
                {cache.usage.incomplete && "（统计不完整）"}
              </span>
              <button
                className="primary"
                onClick={() => {
                  setReviewing(false);
                  openTermList(null);
                }}
              >
                查看全部术语 <ChevronRight size={15} />
              </button>
            </div>
          </>
        )}
      </>
    );
  }
  return (
    <>
      <div className="heading-row">
        <h1>
          {!preparing && tab === "library" && showTerms ? "术语表" : "知识空间"}
        </h1>
        {!preparing && tab === "library" && showTerms && (
          <button className="ghost" onClick={() => setShowTerms(false)}>
            ← 返回领域资料
          </button>
        )}
        {cache && !preparing && !(tab === "library" && showTerms) && (
          <button
            onClick={() => {
              setResult(null);
              setPreparing(true);
            }}
          >
            ＋ 准备领域
          </button>
        )}
        {!cache && preparing && (
          <button
            onClick={() => {
              setTab("learning");
              setPreparing(false);
            }}
          >
            学习积累
          </button>
        )}
        {cache && preparing && (
          <button className="ghost" onClick={() => setPreparing(false)}>
            返回知识库
          </button>
        )}
      </div>
      {!!libraries.length && (
        <section className="knowledge-libraries" aria-label="已保存的知识领域">
          <header>
            <h2>
              我的领域 <small>{libraries.length}</small>
            </h2>
            <span>
              {libraries.filter((library) => library.cache.enabled).length}{" "}
              个已启用 · 可同时使用
            </span>
          </header>
          <div className="knowledge-library-grid">
            {libraries.map((library) => (
              <article
                key={library.id}
                className={library.id === libraryId ? "selected" : ""}
              >
                <button
                  className="knowledge-library-open"
                  aria-pressed={library.id === libraryId}
                  onClick={() => {
                    setPreparing(false);
                    setShowTerms(false);
                    setTab("library");
                    setReviewing(false);
                    setDomain(library.cache.domain);
                    setDrafts((old) => ({
                      ...old,
                      [library.cache.domain]: library.cache.focus,
                    }));
                    onSelectLibrary?.(library.id);
                  }}
                >
                  <strong>{library.cache.domain}</strong>
                  <span>{library.cache.focus || "通用领域资料"}</span>
                  <small>
                    {library.cache.entries.length} 条词汇 ·
                    {library.cache.updatedAt.slice(0, 10)}
                    {stale(library.cache.updatedAt, now) &&
                      " · 已满 90 天，建议复核"}
                  </small>
                </button>
                <button
                  className="knowledge-library-toggle"
                  aria-label={`启用领域：${library.cache.domain} ${library.cache.focus}`}
                  aria-pressed={library.cache.enabled}
                  onClick={() =>
                    onToggleLibrary?.(library.id, !library.cache.enabled)
                  }
                >
                  {library.cache.enabled ? "✓ 已启用" : "启用"}
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
      {active && (
        <p className="knowledge-session-notice" role="status">
          会议进行中，新准备的知识库将在下次会话生效。
        </p>
      )}
      {!!ambiguous.length && (
        <details className="knowledge-session-notice">
          <summary>
            已启用领域中有 {ambiguous.length} 个词或别名存在不同译法
          </summary>
          <p>可在对应术语详情中核对译法和别名，或停用不需要的领域。</p>
          {ambiguous.map(([term, translations]) => (
            <p key={term}>
              {term} · {[...translations].join(" / ")}
            </p>
          ))}
        </details>
      )}
      {preparing ? (
        <div className="knowledge-prepare">
          <ErrorNotice
            message={result?.message}
            kind={result?.cancelled ? "info" : "error"}
          />
          {result && trace.log.length > 0 && <ActivityLog trace={trace} />}
          <div className="intro">
            <h2>准备你关心的领域</h2>
            <p className="subtitle">
              可选择多个方向，也可以补充自定义主题，一起生成知识库。
            </p>
          </div>
          <div className="domains">
            {domains.map(({ name, icon, description }) => (
              <button
                className={"domain " + (domain === name ? "selected" : "")}
                key={name}
                aria-pressed={domain === name}
                onClick={() => setDomain(name)}
              >
                <span className="domain-glyph">{icon}</span>
                <strong>{name}</strong>
                <small>{description}</small>
                <span className="check">✓</span>
              </button>
            ))}
          </div>
          <div className="focus-area">
            <div className="label-line">
              <label htmlFor="knowledge-focus">关注方向</label>
              <span>
                {research
                  ? "可多选，每个方向可指定会议"
                  : current?.groups.length
                    ? "可多选，选中后可修改"
                    : "用分号分隔多个主题"}
              </span>
              <span aria-live="polite">已选 {choices.size} 项</span>
              {choices.size > 0 && (
                <button
                  className="ghost clear-focus"
                  onClick={() => setFocus("")}
                >
                  清空方向
                </button>
              )}
            </div>
            {current?.groups.map(({ label, topics }) => (
              <div
                className="focus-group"
                key={label}
                role="group"
                aria-label={label}
              >
                <span>{label}</span>
                <div className="chips">
                  {topics.map((topic) => (
                    <button
                      className="chip"
                      key={topic}
                      aria-pressed={choices.has(topic)}
                      onClick={() => setFocus(toggle(topic))}
                    >
                      {topic}
                      {research && (
                        <small>
                          {venuesFor(topic)?.slice(0, 2).join(" · ")}
                        </small>
                      )}
                    </button>
                  ))}
                </div>
                {research &&
                  topics.map((topic) => {
                    const selectedArea = selectedResearchArea(
                      choices.get(topic) ?? "",
                    );
                    if (!selectedArea) return null;
                    return (
                      <div
                        key={topic}
                        className="venue-picker"
                        role="group"
                        aria-label={topic + "学术会议"}
                      >
                        <strong>{selectedArea.area}</strong>
                        {["", ...selectedArea.venues].map((venue) => (
                          <button
                            key={venue}
                            className="chip"
                            aria-pressed={(selectedArea.venue ?? "") === venue}
                            onClick={() => setFocus(setVenue(topic, venue))}
                          >
                            {venue || "不限会议"}
                          </button>
                        ))}
                      </div>
                    );
                  })}
              </div>
            ))}
            <textarea
              rows={2}
              id="knowledge-focus"
              className="knowledge-focus-input"
              aria-label="知识关注方向"
              value={draft}
              aria-invalid={overLimit}
              aria-describedby="focus-help"
              onChange={(e) => setFocus(e.target.value)}
              placeholder={current?.example ?? "输入具体主题"}
            />
            <small id="focus-help" role={overLimit ? "alert" : undefined}>
              {overLimit
                ? "关注方向合计最多 600 字，请精简后再生成。"
                : "可用分号或换行补充主题，所有方向将合并为一个知识库。"}
            </small>
          </div>
          <div className="setup-footer">
            <p className="hint">
              {broadLlvm
                ? "将从 LLVM / Clang 官方文档提取术语并保存到本机。"
                : research
                  ? "优先检索相关学术会议和论文，提取术语保存到本机。"
                  : "将按主题检索公开资料并提取术语保存到本机。"}
            </p>
            {hasKey ? (
              <button
                className="primary"
                disabled={!desktop || invalidFocus}
                onClick={() => void generate()}
              >
                生成知识库 →
              </button>
            ) : (
              <button className="primary" onClick={openSettings}>
                先连接 OpenAI →
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="knowledge-tabs">
            <button
              className={tab === "library" ? "active" : ""}
              aria-pressed={tab === "library"}
              onClick={() => (cache ? setTab("library") : setPreparing(true))}
            >
              领域资料 <span>{cache?.entries.length || 0}</span>
            </button>
            <button
              className={tab === "learning" ? "active" : ""}
              aria-pressed={tab === "learning"}
              onClick={() => setTab("learning")}
            >
              学习积累 <span>{settings.terms.length}</span>
            </button>
          </div>
          {tab === "library" ? (
            showTerms ? (
              <section aria-label="领域术语表">
                <div className="knowledge-toolbar">
                  <span role="status">
                    {cache?.focus || cache?.domain} · {filtered.length} 条术语
                  </span>
                  {nameCount > 0 && (
                    <button
                      className="small"
                      aria-pressed={checkNames}
                      onClick={() => {
                        setCheckNames(!checkNames);
                        setSelected(null);
                        setTermPage(0);
                      }}
                    >
                      {checkNames ? "✓ " : ""}主词含中文
                    </button>
                  )}
                  <input
                    type="search"
                    aria-label="搜索术语"
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setTermPage(0);
                      setSelected(null);
                    }}
                    placeholder="搜索术语、缩写、译法或例句"
                  />
                </div>
                {areas.size > 1 && (
                  <div
                    className="term-areas"
                    aria-label="按子主题筛选"
                    role="group"
                  >
                    {[null, ...areas.keys()].map((name) => (
                      <button
                        key={JSON.stringify(name)}
                        aria-pressed={areaFilter === name}
                        onClick={() => {
                          setAreaFilter(name);
                          setTermPage(0);
                          setSelected(null);
                        }}
                      >
                        {name === null ? "全部" : name || "未分类"} ·{" "}
                        {name === null
                          ? matches.length
                          : (matchingAreas.get(name) ?? 0)}
                      </button>
                    ))}
                  </div>
                )}
                <div
                  className={"knowledge-browser " + (entry ? "has-detail" : "")}
                >
                  <div className="knowledge-term-table">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">术语（A–Z）</th>
                          <th scope="col">字幕译法</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleTerms.map((term) => (
                          <tr
                            key={term.term}
                            className={selected === term.term ? "active" : ""}
                          >
                            <td>
                              <button
                                className="ghost"
                                type="button"
                                aria-expanded={selected === term.term}
                                onClick={() =>
                                  setSelected(
                                    selected === term.term ? null : term.term,
                                  )
                                }
                              >
                                {term.term}
                              </button>
                              {areaFilter === null && areas.size > 1 && (
                                <small className="term-area-label">
                                  {term.coverageArea || "未分类"}
                                </small>
                              )}
                            </td>
                            <td>{term.translation}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!visibleTerms.length && (
                      <div className="records-empty">没有匹配的术语</div>
                    )}
                    {pageCount > 1 && (
                      <nav
                        className="knowledge-pagination"
                        aria-label="术语分页"
                      >
                        <span>
                          第 {pageIndex + 1} / {pageCount} 页
                        </span>
                        <button
                          className="small"
                          disabled={pageIndex === 0}
                          onClick={() => {
                            setTermPage(pageIndex - 1);
                            setSelected(null);
                          }}
                        >
                          上一页
                        </button>
                        <button
                          className="small"
                          disabled={pageIndex === pageCount - 1}
                          onClick={() => {
                            setTermPage(pageIndex + 1);
                            setSelected(null);
                          }}
                        >
                          下一页
                        </button>
                      </nav>
                    )}
                  </div>
                  {entry && (
                    <aside className="knowledge-detail">
                      <button
                        className="ghost close"
                        aria-label="关闭术语详情"
                        onClick={() => setSelected(null)}
                      >
                        ×
                      </button>
                      <span className="eyebrow">
                        {entry.coverageArea || "领域词汇"}
                      </span>
                      <h2>{entry.term}</h2>
                      {hasChineseHeadword(entry) && (
                        <p className="knowledge-session-notice">
                          主词含中文。可对照别名、例句和原始资料核对英文说法。
                        </p>
                      )}
                      <p>{entry.meaning}</p>
                      {!!entry.aliases?.length && (
                        <>
                          <h3>缩写与别名</h3>
                          <p>{entry.aliases.join(" · ")}</p>
                        </>
                      )}
                      <h3>字幕表达</h3>
                      <p>{entry.translation}</p>
                      {libraryId && (
                        <TermEditor
                          key={libraryId + entry.term}
                          libraryId={libraryId}
                          entry={entry}
                          save={onCache}
                          fail={fail}
                        />
                      )}
                      {entry.example && (
                        <>
                          <h3>英文例句（模型生成）</h3>
                          <p lang="en">{entry.example}</p>
                        </>
                      )}
                      <h3>资料来源</h3>
                      {entry.sourceUrls.map((url) => (
                        <button
                          key={url}
                          onClick={() =>
                            void api("open_knowledge_source", { url }).catch(
                              fail,
                            )
                          }
                        >
                          {cache?.sources.find((s) => s.url === url)?.title ||
                            new URL(url).hostname}{" "}
                          ↗
                        </button>
                      ))}
                    </aside>
                  )}
                </div>
                <div className="knowledge-footer">
                  <span>{cache?.sources.length || 0} 个资料来源</span>
                  <span>本次准备费用 {money(cache?.usage.estimatedUsd)}</span>
                </div>
              </section>
            ) : (
              <>
                <div className="knowledge-overview knowledge-overview-link">
                  <button
                    type="button"
                    className="knowledge-open-terms"
                    onClick={() => openTermList(null)}
                  >
                    <span className="knowledge-emblem" aria-hidden="true">
                      ▦
                    </span>
                    <span className="knowledge-overview-name">
                      <strong>{cache?.domain}</strong>
                      <small>
                        {cache?.focus || "领域资料与专业表达"} · 更新于{" "}
                        {cache ? date(cache.updatedAt) : ""}
                      </small>
                    </span>
                    <span className="knowledge-overview-stats">
                      <b>{cache?.entries.length}</b>
                      <small>专业词汇</small>
                    </span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                  <button
                    className={cache?.enabled ? "active small" : "small"}
                    aria-pressed={cache?.enabled ?? false}
                    onClick={() =>
                      void api<Knowledge>("set_knowledge_enabled", {
                        enabled: !cache?.enabled,
                        libraryId,
                      })
                        .then(onCache)
                        .catch(fail)
                    }
                  >
                    {cache?.enabled ? "● 已启用" : "启用"}
                  </button>
                </div>
                {cache && (
                  <div className="knowledge-summary">
                    <div className="generation-stats">
                      {nameCount > 0 && (
                        <button
                          className="research-link"
                          onClick={() => openTermList(null, true)}
                        >
                          核对含中文的主词 · {nameCount} 条
                          <ChevronRight size={13} aria-hidden="true" />
                        </button>
                      )}
                      <span>{cache.sources.length} 个资料来源</span>
                      <span>{cache.usage.webSearchCalls} 次网页工具调用</span>
                      <span>
                        预估费用 {money(cache.usage.estimatedUsd)}
                        {cache.usage.incomplete && "（统计不完整）"}
                      </span>
                    </div>
                    {[...areas.keys()].some(Boolean) ? (
                      <div
                        className="term-areas"
                        role="group"
                        aria-label="按子主题查看术语"
                      >
                        {[...areas].map(([name, count]) => (
                          <button key={name} onClick={() => openTermList(name)}>
                            {name || "未分类"} · {count} 条
                            <ChevronRight size={13} aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {missing.length > 0 && (
                      <p className="knowledge-session-notice" role="status">
                        本次保存后，以下子主题没有独立词条：{missing.join("、")}
                      </p>
                    )}
                    {showLog && <ActivityLog trace={trace} />}
                  </div>
                )}
              </>
            )
          ) : (
            <>
              <section className="learning-intro">
                <h2>从对话中积累专业表达</h2>
                <p>
                  会话中重复出现的技术词会成为候选；保留后，后续会话会继续使用。
                </p>
              </section>
              <div className="vocabulary-tools">
                <label>
                  导入词表
                  <input
                    type="file"
                    accept=".txt,.json"
                    disabled={working}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (file) void readTerms(file);
                    }}
                  />
                </label>
                <button
                  disabled={!settings.terms.length}
                  onClick={() =>
                    downloadBlob(
                      new Blob([JSON.stringify(settings.terms, null, 2)], {
                        type: "application/json",
                      }),
                      "livecap-terms.json",
                    )
                  }
                >
                  导出 JSON
                </button>
              </div>
              {pending && (
                <Dialog title="合并个人词汇" close={() => setPending(null)}>
                  <p>已跳过重复项，将新增 {pending.length} 个词汇。</p>
                  <p className="import-preview">{pending.join(" · ")}</p>
                  <div className="dialog-actions">
                    <button disabled={working} onClick={() => setPending(null)}>
                      取消
                    </button>
                    <button
                      className="primary"
                      disabled={working || !pending.length}
                      onClick={() =>
                        void saveTerms([...settings.terms, ...pending])
                      }
                    >
                      合并保存
                    </button>
                  </div>
                </Dialog>
              )}
              <p className="hint">
                支持每行一词的 TXT 和 JSON 字符串数组。 命中按最近保留的{" "}
                {sources.length} 段已确认原文统计。
              </p>
              <h3 className="learning-heading">
                已保留 · {settings.terms.length}
              </h3>
              <div className="learned-grid">
                {settings.terms.map((t) => (
                  <div key={t}>
                    <b>{t}</b>
                    <small>命中 {hitCount(t, sources)} 段</small>
                    <button
                      className="ghost"
                      disabled={working}
                      aria-label={"移除词汇 " + t}
                      onClick={() =>
                        void saveTerms(settings.terms.filter((v) => v !== t))
                      }
                    >
                      移除
                    </button>
                  </div>
                ))}
              </div>
              {!settings.terms.length && (
                <div className="records-empty">还没有保留的词汇</div>
              )}
              <h3 className="learning-heading">
                本次会话候选 · {learned.length}
              </h3>
              <div className="learning-list">
                {learned.map((t) => (
                  <div key={t.term}>
                    <div>
                      <strong>{t.term}</strong>
                      <small>出现 {t.occurrences} 次</small>
                    </div>
                    <button
                      disabled={
                        working ||
                        settings.terms.some(
                          (v) => v.toLowerCase() === t.term.toLowerCase(),
                        )
                      }
                      onClick={() =>
                        void saveTerms([...settings.terms, t.term])
                      }
                    >
                      {settings.terms.some(
                        (v) => v.toLowerCase() === t.term.toLowerCase(),
                      )
                        ? "已保留"
                        : "保留词汇"}
                    </button>
                    {dismiss && (
                      <button
                        className="ghost"
                        disabled={working}
                        onClick={() => void dismiss(t.term).catch(fail)}
                      >
                        忽略
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {!learned.length && (
                <p className="subtitle">开始翻译后，候选词汇会显示在这里。</p>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
