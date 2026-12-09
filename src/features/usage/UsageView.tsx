import { useState } from "react";
import type { KnowledgeUsage, Usage } from "../../api/client";
import { UsageChart } from "../../components/UsageChart";
import { date, money, time } from "../../lib/format";

export type UsageRow = {
  id: string;
  title: string;
  createdAt: string;
  durationMs: number;
  usage?: Usage | null;
  knowledge?: KnowledgeUsage;
};

const usageCost = (row: UsageRow) =>
  row.knowledge ? row.knowledge.estimatedUsd : row.usage?.estimated_usd;

const costColors = ["#738c61", "#9caf88", "#b4a3c7", "#ce8b6f"];

function UsageTokens({ value }: { value: number | null | undefined }) {
  if (value == null) return <>—</>;
  const amount = value / 1_000_000;
  const display =
    value > 0 && value < 100
      ? "<0.0001"
      : amount.toLocaleString("zh-CN", { maximumFractionDigits: 4 });
  return (
    <span title={`${value.toLocaleString("zh-CN")} tokens`}>{display} M</span>
  );
}

export function UsageView({ records }: { records: UsageRow[] }) {
  const [days, setDays] = useState(7),
    [metric, setMetric] = useState("cost"),
    [selected, setSelected] = useState<number | null>(null);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const start = now.getTime() - (days - 1) * 86400000;
  const events = records.filter((r) => Date.parse(r.createdAt) >= start);
  const sum = (
    field: "transcription_usd" | "translation_usd" | "analysis_usd",
  ) => events.reduce((n, r) => n + (r.usage?.[field] || 0), 0);
  const total = events.reduce((n, r) => n + (usageCost(r) ?? 0), 0),
    minutes = events.reduce((n, r) => n + r.durationMs / 60000, 0),
    known = events.filter((r) => usageCost(r) != null).length;
  const daily = Array.from({ length: days }, (_, i) => {
    const d = start + i * 86400000;
    const rs = events.filter(
      (r) =>
        Date.parse(r.createdAt) >= d && Date.parse(r.createdAt) < d + 86400000,
    );
    return {
      day: d,
      records: rs,
      cost: rs.reduce((n, r) => n + (usageCost(r) ?? 0), 0),
      minutes: rs.reduce((n, r) => n + r.durationMs / 60000, 0),
    };
  });
  const knowledgeRows = events.filter((r) => r.knowledge);
  const knownKnowledge = knowledgeRows.some((r) => usageCost(r) != null);
  const knownSession = events.some((r) => r.usage?.estimated_usd != null);
  const knowledgeCost = knowledgeRows.reduce(
    (n, r) => n + (r.knowledge?.estimatedUsd ?? 0),
    0,
  );
  const parts = [
    sum("transcription_usd"),
    sum("translation_usd"),
    sum("analysis_usd"),
    knowledgeCost,
  ];
  let offset = 0;
  const stops =
    total > 0
      ? parts.map((part, i) => {
          const from = offset;
          offset += part;
          return `${costColors[i]} ${(from / total) * 100}% ${(offset / total) * 100}%`;
        })
      : [];
  const rows =
    selected === null
      ? events
      : daily.find((d) => d.day === selected)?.records || [];
  return (
    <div className="usage-dashboard">
      <div className="usage-page-heading">
        <div>
          <h1>用量</h1>
          <p>字幕、会议与知识准备的用量和预计费用</p>
        </div>
        <div className="segmented" role="group" aria-label="用量统计时间范围">
          {[7, 30].map((n) => (
            <button
              key={n}
              className={days === n ? "active" : ""}
              aria-pressed={days === n}
              onClick={() => {
                setDays(n);
                setSelected(null);
              }}
            >
              近 {n} 天
            </button>
          ))}
        </div>
      </div>
      <div className="usage-hero">
        <div className="usage-total">
          <span>已统计费用 USD</span>
          <strong>{known ? money(total) : "—"}</strong>
          <p>
            {known} / {events.length} 条记录有费用数据
          </p>
        </div>
        <div>
          <span>收音时长</span>
          <strong>
            {Math.floor(minutes / 60)}
            <small>小时</small> {Math.floor(minutes % 60)}
            <small>分</small>
          </strong>
        </div>
        <div>
          <span>使用次数</span>
          <strong>
            {events.length}
            <small>条</small>
          </strong>
        </div>
        <div>
          <span>知识准备费用</span>
          <strong>{money(knownKnowledge ? knowledgeCost : null)}</strong>
        </div>
      </div>
      <div className="usage-charts">
        <section className="trend-card">
          <header>
            <h2>使用趋势</h2>
            <div className="segmented" role="group" aria-label="趋势指标">
              {[
                ["cost", "费用"],
                ["minutes", "时长"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  className={metric === id ? "active" : ""}
                  aria-pressed={metric === id}
                  onClick={() => setMetric(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </header>
          <div className="chart-unit">{metric === "cost" ? "USD" : "分钟"}</div>
          <UsageChart
            daily={daily}
            metric={metric}
            selected={selected}
            onSelect={setSelected}
          />
        </section>
        <section className="breakdown-card">
          <h2>费用构成</h2>
          <div
            className="cost-donut"
            style={{
              background:
                total > 0 ? `conic-gradient(${stops.join(", ")})` : "#e9ece5",
            }}
          >
            <span>
              <small>已统计费用</small>
              <strong>{known ? money(total) : "—"}</strong>
            </span>
          </div>
          <div className="cost-legend">
            {["语音转录", "字幕翻译", "纪要与问答", "知识准备"].map(
              (label, i) => (
                <div key={label}>
                  <i style={{ background: costColors[i] }} />
                  <span>{label}</span>
                  <b>
                    {(i === 3 ? knownKnowledge : knownSession)
                      ? money(parts[i])
                      : "—"}
                  </b>
                </div>
              ),
            )}
          </div>
        </section>
      </div>
      <section className="record-costs">
        <header>
          <h2 id="usage-cost-heading">费用明细</h2>
          {selected !== null && (
            <button onClick={() => setSelected(null)}>显示全部</button>
          )}
        </header>
        <p id="usage-table-hint" className="usage-scroll-hint">
          表格可左右滚动，查看完整明细。
        </p>
        <div
          className="usage-cost-table"
          role="region"
          aria-labelledby="usage-cost-heading"
          aria-describedby="usage-table-hint"
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                {[
                  "记录",
                  "日期",
                  "时长",
                  "输入 Token",
                  "输出 Token",
                  "网页调用",
                  "费用",
                ].map((label) => (
                  <th scope="col" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const input =
                  row.knowledge?.inputTokens ?? row.usage?.input_tokens;
                const output =
                  row.knowledge?.outputTokens ?? row.usage?.output_tokens;
                return (
                  <tr key={row.id}>
                    <th scope="row">{row.title}</th>
                    <td>{date(row.createdAt)}</td>
                    <td>{row.knowledge ? "—" : time(row.durationMs)}</td>
                    <td>
                      <UsageTokens value={input} />
                    </td>
                    <td>
                      <UsageTokens value={output} />
                    </td>
                    <td>
                      {row.knowledge
                        ? `${row.knowledge.webSearchCalls} 次`
                        : "—"}
                    </td>
                    <td>
                      <strong
                        title={
                          row.usage
                            ? `语音转录 ${money(row.usage.transcription_usd)} · 字幕翻译 ${money(row.usage.translation_usd)} · 纪要与问答 ${money(row.usage.analysis_usd)}`
                            : undefined
                        }
                      >
                        {money(usageCost(row))}
                        {(row.knowledge?.incomplete ?? row.usage?.incomplete)
                          ? " *"
                          : ""}
                      </strong>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && (
            <div className="records-empty">这段时间还没有用量记录</div>
          )}
        </div>
      </section>
      <p className="usage-footnote">
        费用根据本地统计的用量估算，缺失数据不计为零，*
        表示统计不完整；最终金额以服务商账单为准。知识准备统计已成功保存的任务。
      </p>
    </div>
  );
}
