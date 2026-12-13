import { useEffect, useState } from "react";
import { Clock3, Globe2, BookOpen, Sparkles } from "lucide-react";
import { textModels, type TextModel } from "../../api/client";
import { durationClock } from "../../lib/format";
import { stageNames, type GenerationTrace } from "./generationTrace";

export function ActivityLog({
  trace,
  live = false,
}: {
  trace: GenerationTrace;
  live?: boolean;
}) {
  const elapsed = durationClock(Math.max(0, trace.log[0].time - trace.started));
  return (
    <details className="generation-log" open={live}>
      <summary>
        {live ? "实时动态" : "上次生成记录"} · 最近 {trace.log.length} 条
        {trace.saved && ` · 用时 ${elapsed}`}
      </summary>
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
    <span className="generation-time">
      <Clock3 size={13} /> {durationClock(Math.max(0, now - started))}
      {now - last >= 15000 && (
        <span>距上次更新 {Math.floor((now - last) / 1000)} 秒</span>
      )}
    </span>
  );
}

export function GenerationProgress({
  domain,
  focus,
  model,
  trace,
  cancelling,
  cancel,
}: {
  domain: string;
  focus: string;
  model: TextModel;
  trace: GenerationTrace;
  cancelling: boolean;
  cancel: () => void;
}) {
  const { progress, areas, log } = trace;
  const { stage, completed, total, area } = progress;
  const pending = stage === "planning" || stage === "saving";
  const unit =
    stage === "reading-documents"
      ? "份文档"
      : stage === "extracting-documents"
        ? "批正文"
        : "个主题";
  const current = log[0];
  const detail =
    progress.activity?.kind === "searched" || progress.activity?.kind === "read"
      ? current.detail
      : progress.activity?.kind === "writing"
        ? `已接收 ${progress.activity.characters} 个字符`
        : undefined;
  return (
    <section className="knowledge-progress">
      <div className="preparation-header">
        <div className="preparation-orbit">
          <Sparkles />
        </div>
        <div>
          <span className="progress-kicker">
            {textModels[model]} · 知识准备
          </span>
          <h2>正在准备{domain}知识</h2>
          {focus && <p>{focus}</p>}
        </div>
        <button disabled={cancelling || stage === "saving"} onClick={cancel}>
          {cancelling ? "正在取消…" : "取消生成"}
        </button>
      </div>
      <div className="preparation-current" aria-live="polite">
        <div>
          <span>
            {area || progress.activity ? stageNames[stage] : "当前阶段"}
          </span>
          <strong>{cancelling ? "正在停止任务" : area || current.title}</strong>
          {progress.activity && !cancelling && (
            <p>{[area && current.title, detail].filter(Boolean).join(" · ")}</p>
          )}
          {!progress.activity && stage === "planning" && (
            <p>正在等待模型返回子主题清单…</p>
          )}
        </div>
        {!pending && (
          <b>
            {completed} / {total} {unit}
          </b>
        )}
      </div>
      <progress
        aria-label={stageNames[stage] + "进度"}
        max={Math.max(total, 1)}
        value={pending ? undefined : completed}
      />
      <div className="generation-stats">
        <Elapsed started={trace.started} last={current.time} />
        <span>
          <Globe2 size={14} />
          {trace.sites.size} 个来源网站
        </span>
        {trace.calls > 0 && <span>{trace.calls} 次网页工具调用</span>}
        <span>
          <BookOpen size={14} />
          已提取 {trace.terms} 条（去重前）
        </span>
      </div>
      {areas.length > 0 && (
        <div className="generation-areas" aria-label="研究范围">
          {areas.map((name) => {
            const stats = trace.byArea.get(name);
            return (
              <span
                key={name}
                aria-current={area === name ? "step" : undefined}
              >
                {name}
                {stats && stats.links > 0 && ` · ${stats.links} 个链接`}
                {stats && stats.terms > 0 && ` · ${stats.terms} 条术语`}
              </span>
            );
          })}
        </div>
      )}
      <ActivityLog trace={trace} live />
    </section>
  );
}
