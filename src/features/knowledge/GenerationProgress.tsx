import { useEffect, useRef, useState } from "react";
import {
  Clock3,
  Check,
  Circle,
  CircleCheck,
  CircleDot,
  ChevronRight,
  ChevronDown,
  Search,
  BookOpen,
} from "lucide-react";
import { textModels, type TextModel } from "../../api/client";
import { durationClock } from "../../lib/format";
import { ResearchLandscape } from "./ResearchLandscape";
import { stageNames, type GenerationTrace } from "./generationTrace";

export function ActivityLog({
  trace,
  live = false,
}: {
  trace: GenerationTrace;
  live?: boolean;
}) {
  return (
    <details className="generation-log">
      <summary>
        {live ? "查看活动记录" : "上次生成记录"} · 最近 {trace.log.length} 条
        {trace.saved &&
          !live &&
          ` · 用时 ${durationClock(
            Math.max(0, trace.log[0].time - trace.started),
          )}`}
      </summary>
      {live && (
        <p>
          {trace.sites.size} 个来源网站 · {trace.calls} 次网页工具调用
        </p>
      )}
      <ol>
        {trace.log.map(({ time, title, detail }, index) => (
          <li key={index}>
            <time>{durationClock(Math.max(0, time - trace.started))}</time>
            <div>
              <strong>{title}</strong>
              {detail && <p>{detail}</p>}
            </div>
          </li>
        ))}
      </ol>
    </details>
  );
}

function Elapsed({ started, last }: { started: number; last: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className="research-clock">
      <Clock3 size={13} /> {durationClock(Math.max(0, now - started))}
      {now - last >= 15000 && (
        <span>距上次更新 {Math.floor((now - last) / 1000)} 秒</span>
      )}
    </span>
  );
}

const phases = ["规划", "检索", "提取", "完成"];
function phaseOf(trace: GenerationTrace) {
  if (trace.saved) return 3;
  switch (trace.progress.stage) {
    case "planning":
      return 0;
    case "reading-documents":
    case "researching":
      return 1;
    default:
      return 2;
  }
}

function phaseMessage(trace: GenerationTrace, cancelling: boolean) {
  const { saved, progress, log } = trace;
  const { stage, activity, area } = progress;
  if (saved) return `已收录 ${trace.terms} 条术语`;
  if (cancelling) return "正在取消，请稍候…";
  if (activity?.kind === "retry" || activity?.kind === "skipped")
    return log[0].title;
  if (stage === "planning")
    return activity?.kind === "plan" ? "研究计划已就绪" : "正在拟定研究计划…";
  if (stage === "saving") return "正在保存已核对的词条和来源…";
  if (!area)
    return stage === "extracting" ? "正在汇总补充检索的术语" : log[0].title;
  if (activity?.kind === "terms") return log[0].title;
  if (activity?.kind === "sources") return `${area} · ${log[0].title}`;
  return stage === "extracting"
    ? `正在提取「${area}」的专业术语`
    : `正在查阅「${area}」相关资料`;
}

const sitePreviewLimit = 8;

function SourceSites({ sites }: { sites: string[] }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? sites : sites.slice(0, sitePreviewLimit);
  return (
    <div className="research-sources">
      <div className="research-row">
        <strong>本主题来源 · {sites.length} 个网站</strong>
        {sites.length > sitePreviewLimit && (
          <button
            className="research-link"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded
              ? "收起"
              : `展开其余 ${sites.length - sitePreviewLimit} 个`}
            <ChevronDown size={14} />
          </button>
        )}
      </div>
      <ul className="research-sites" aria-label="来源网站">
        {visible.map((site) => (
          <li key={site}>
            <b aria-hidden="true">
              {site
                .replace(/^www\./, "")
                .charAt(0)
                .toUpperCase()}
            </b>
            <span>{site}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ResearchTopics({
  trace,
  openTerms,
}: {
  trace: GenerationTrace;
  openTerms?: (name: string) => void;
}) {
  const { areas, progress, byArea, saved } = trace;
  const [pinned, setPinned] = useState<string | null>(null);
  const active = saved ? null : progress.area;
  const name = pinned ?? active ?? areas[0];
  const topic = byArea.get(name);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = list.current;
    const button = container?.querySelector<HTMLElement>(
      '[aria-pressed="true"]',
    );
    if (container && button && container.scrollWidth > container.clientWidth) {
      container.scrollLeft =
        button.offsetLeft - (container.clientWidth - button.clientWidth) / 2;
    }
  }, [name]);

  if (!name)
    return (
      <p className="research-placeholder">
        {trace.log[0].title} · 研究主题将在规划完成后显示
      </p>
    );
  const { stage, activity } = progress;
  const extracting = stage === "extracting" || stage === "extracting-documents";
  const reading = stage === "reading-documents";
  const unit = reading
    ? "份文档"
    : stage === "extracting-documents"
      ? "批正文"
      : "个主题";
  const count =
    saved || stage === "saving" || stage === "planning"
      ? `${areas.length} 项`
      : stage === "extracting" && !active
        ? "汇总补充资料"
        : `${progress.completed}/${progress.total} ${unit}`;
  const sites = topic?.sites ?? [];
  const examples = topic?.examples ?? [];
  const current = name === active;
  const waiting = !saved && !current && !topic;
  const summary = [
    topic?.links && `${topic.links} 个链接`,
    topic?.terms && `${topic.terms} 条术语`,
  ]
    .filter(Boolean)
    .join(" · ");
  function description() {
    if (waiting) {
      if (extracting || stage === "saving") return "暂无可展示的资料。";
      return "等待检索，开始后会在这里显示来源。";
    }
    if (saved && !topic?.terms) return "保存后该主题没有独立词条。";
    if (!current) return summary || "正在收集资料";
    switch (activity?.kind) {
      case "terms":
      case "sources":
        return summary || "本批暂无可用资料";
      case "writing":
        if (extracting) {
          return `正在生成词条，已接收 ${activity.characters} 个字符。本批校验后显示预览。`;
        }
        return trace.log[0].title;
      case "read":
        return `已读取 ${activity.site} 的资料`;
      case "searched":
        return "已完成搜索，正在整理检索结果";
      default:
        return trace.log[0].title;
    }
  }
  return (
    <div className="research-grid">
      <div>
        <div className="research-row">
          <h3>研究主题</h3>
          <small>{count}</small>
        </div>
        <div
          className="research-list"
          ref={list}
          role="group"
          aria-label="研究主题"
        >
          {areas.map((area) => {
            const row = byArea.get(area);
            const busy =
              active === area &&
              activity?.kind !== "sources" &&
              activity?.kind !== "terms";
            const Icon = busy
              ? CircleDot
              : row?.terms || (row?.links && !extracting && !saved)
                ? CircleCheck
                : Circle;
            const label = busy
              ? extracting
                ? "正在提取"
                : "正在查阅"
              : row?.terms
                ? `${row.terms} 条术语`
                : saved
                  ? "无独立词条"
                  : row?.links
                    ? `${row.links} 个链接`
                    : extracting
                      ? "等待提取"
                      : "等待检索";
            return (
              <button
                key={area}
                aria-pressed={name === area}
                onClick={() => setPinned(area === active ? null : area)}
              >
                <Icon size={16} />
                <span>
                  {area}
                  <small>{label}</small>
                </span>
                {name === area && <ChevronRight size={14} />}
              </button>
            );
          })}
        </div>
      </div>
      <article key={name}>
        <div className="research-row">
          <h3>{name}</h3>
          {active && !current && (
            <button className="research-link" onClick={() => setPinned(null)}>
              跟随当前主题
            </button>
          )}
        </div>
        <p className="research-desc">{description()}</p>
        {topic?.query && !extracting && !saved && stage !== "saving" && (
          <div className="research-query">
            <Search size={15} />
            {topic.query}
          </div>
        )}
        {examples.length > 0 && (
          <div className="research-terms">
            <strong>
              <BookOpen size={15} />
              {saved ? "已收录术语" : "术语预览"}
            </strong>
            {examples.map((example, i) => {
              const [term, ...rest] = example.split(" · ");
              return (
                <div key={i} className="research-row">
                  <span>{term}</span>
                  <span>{rest.join(" · ")}</span>
                </div>
              );
            })}
            {openTerms && (
              <button className="research-link" onClick={() => openTerms(name)}>
                查看该主题全部术语 <ChevronRight size={14} />
              </button>
            )}
          </div>
        )}
        {sites.length > 0 && <SourceSites sites={sites} />}
      </article>
    </div>
  );
}

export function GenerationProgress({
  domain,
  focus,
  model,
  trace,
  cancelling = false,
  cancel,
  openTerms,
}: {
  domain: string;
  focus: string;
  model: TextModel;
  trace: GenerationTrace;
  cancelling?: boolean;
  cancel?: () => void;
  openTerms?: (name: string) => void;
}) {
  const { saved, progress, log, started } = trace;
  const { stage } = progress;
  const phase = phaseOf(trace);
  const status = saved
    ? "已保存到知识空间"
    : cancelling
      ? "正在停止任务"
      : stageNames[stage];
  const message = phaseMessage(trace, cancelling);
  return (
    <section className="knowledge-progress">
      <div className="research-row research-tools">
        <span>
          {textModels[model]} · {domain}
        </span>
        {saved ? (
          <span>用时 {durationClock(Math.max(0, log[0].time - started))}</span>
        ) : (
          <Elapsed started={started} last={log[0].time} />
        )}
        {!saved && cancel && (
          <button disabled={cancelling || stage === "saving"} onClick={cancel}>
            {cancelling ? "正在取消…" : "取消生成"}
          </button>
        )}
      </div>
      <div className="research-hero">
        <ResearchLandscape />
        <div role="status">
          <strong>
            {saved ? <CircleCheck size={15} /> : <i />}
            {status}
          </strong>
          <h2 title={focus || domain}>{focus || domain}</h2>
          <p>{message}</p>
        </div>
      </div>
      <ol className="research-phases" aria-label="生成阶段">
        {phases.map((label, i) => {
          const done = i < phase || saved;
          return (
            <li
              key={label}
              aria-current={i === phase ? "step" : undefined}
              className={done ? "passed" : undefined}
            >
              <b>{done ? <Check size={13} /> : i + 1}</b>
              {stage === "supplementing" && !saved && i === 2 ? "补查" : label}
            </li>
          );
        })}
      </ol>
      <ResearchTopics trace={trace} openTerms={openTerms} />
      {!saved && (
        <div className="generation-stats">
          <span>共 {trace.sites.size} 个来源网站</span>
          {trace.terms > 0 && <span>已提取 {trace.terms} 条（去重前）</span>}
        </div>
      )}
      <ActivityLog trace={trace} live={!saved} />
    </section>
  );
}
