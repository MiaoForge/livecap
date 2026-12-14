import { api, desktop, analysisLabels } from "../../api/client";
import { useMemo, useState, useEffect } from "react";
import {
  AudioLines,
  ChevronRight,
  FileText,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { RecordSummary } from "../../api/client";
import { durationClock } from "../../lib/format";

const kinds = ["全部", "含录音", "仅文字", "部分记录"] as const;
type ArchiveView = {
  query: string;
  kind: (typeof kinds)[number];
  order: "recent" | "oldest" | "longest";
  limit: number;
};
export const defaultArchive: ArchiveView = {
  query: "",
  kind: "全部",
  order: "recent",
  limit: 40,
};

const stamp = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function recordDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "日期未知" : stamp.format(date);
}

function archiveRows(
  records: RecordSummary[],
  view: ArchiveView,
  hits?: Set<number>,
) {
  const needle = view.query.trim().toLowerCase();
  const rows = records.filter((r) => {
    if (view.kind === "部分记录" && r.status !== "partial") return false;
    if (view.kind === "含录音" && !r.audioAvailable) return false;
    if (view.kind === "仅文字" && r.audioAvailable) return false;
    return !needle || hits?.has(r.id) || r.title.toLowerCase().includes(needle);
  });
  // The native index is sorted by creation time, newest first.
  if (view.order === "oldest") rows.reverse();
  if (view.order === "longest")
    rows.sort((a, b) => b.durationMs - a.durationMs);
  return rows;
}

export function RecordList({
  records,
  search,
  open,
  onDelete,
  onStart,
}: {
  search?: { view: ArchiveView; change: (next: ArchiveView) => void };
  onStart?: () => void;
  onDelete: (record: RecordSummary) => void;
  records: RecordSummary[];
  open: (id: number) => void;
}) {
  const view = search?.view;
  const query = view?.query.trim() ?? "";
  const [result, setResult] = useState<{
    query: string;
    records: RecordSummary[];
    hits?: Set<number>;
  }>();
  useEffect(() => {
    if (!desktop || !query || !records.length) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void api<number[]>("search_records", { query }).then(
        (ids) => {
          if (active) setResult({ query, records, hits: new Set(ids) });
        },
        () => {
          if (active) setResult({ query, records });
        },
      );
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, records]);
  const current =
    result?.query === query && result.records === records ? result : undefined;
  const searching = desktop && !!query && !!records.length && !current;
  const rows = useMemo(
    () => (view ? archiveRows(records, view, current?.hits) : records),
    [records, view, current],
  );
  const visible = view ? rows.slice(0, view.limit) : rows;
  function filter(patch: Partial<ArchiveView>) {
    if (search)
      search.change({ ...search.view, ...patch, limit: defaultArchive.limit });
  }
  return (
    <>
      {view && records.length > 0 && (
        <div className="archive-tools">
          <div className="archive-search">
            <Search size={16} />
            <input
              type="search"
              aria-label="搜索会议记录"
              placeholder="搜索标题、原文、译文或纪要"
              value={view.query}
              onChange={(e) => filter({ query: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Escape") filter({ query: "" });
              }}
            />
            {view.query && (
              <button
                aria-label="清除搜索"
                onClick={() => filter({ query: "" })}
              >
                <X size={15} />
              </button>
            )}
          </div>
          <div className="archive-filters" role="group" aria-label="记录筛选">
            {kinds.map((kind) => (
              <button
                key={kind}
                aria-pressed={kind === view.kind}
                onClick={() => filter({ kind })}
              >
                {kind}
              </button>
            ))}
          </div>
          <small role="status">{rows.length} 条</small>
          <select
            aria-label="记录排序"
            value={view.order}
            onChange={(event) =>
              filter({ order: event.target.value as ArchiveView["order"] })
            }
          >
            <option value="recent">最新优先</option>
            <option value="oldest">最早优先</option>
            <option value="longest">时长优先</option>
          </select>
        </div>
      )}
      {searching && <small role="status">正在搜索会议全文…</small>}
      {current && !current.hits && (
        <small role="alert">全文搜索失败，当前仅显示标题匹配。</small>
      )}
      <div className="document-list">
        {visible.length ? (
          visible.map((r) => (
            <div className="document-row" key={r.id}>
              <button
                className="document-card"
                title={r.title}
                onClick={() => open(r.id)}
              >
                <span
                  className={
                    "document-icon" + (r.audioAvailable ? " has-audio" : "")
                  }
                >
                  {r.audioAvailable ? <AudioLines /> : <FileText />}
                </span>
                <span className="document-info">
                  <span className="document-title">
                    <strong>{r.title}</strong>
                    {r.status === "partial" && (
                      <span className="document-status">部分记录</span>
                    )}
                  </span>
                  <small>
                    {recordDate(r.createdAt)} ·{" "}
                    {r.durationMs > 0 && durationClock(r.durationMs) + " · "}
                    {r.audioAvailable ? "含录音" : "文字记录"}
                    {" · "}
                    {r.analysisState
                      ? analysisLabels[r.analysisState]
                      : "未整理"}
                  </small>
                </span>
                <ChevronRight className="document-arrow" size={16} />
              </button>
              <button
                className="record-delete"
                aria-label={`删除记录：${r.title}`}
                title="删除记录"
                onClick={() => onDelete(r)}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))
        ) : searching ? null : records.length && search ? (
          <div className="records-empty">
            <Search />
            <h2 role="status">没有匹配的会议记录</h2>
            <button
              className="primary"
              onClick={() => filter({ query: "", kind: "全部" })}
            >
              清除搜索和筛选
            </button>
          </div>
        ) : (
          <div className="records-empty">
            <FileText />
            <h2>还没有会议记录</h2>
            <p>结束一次会议翻译后，录音、原文、译文与纪要会显示在这里。</p>
            {onStart && (
              <button className="primary" onClick={onStart}>
                开始会议
              </button>
            )}
          </div>
        )}
        {search && visible.length < rows.length && (
          <button
            className="archive-more"
            onClick={() =>
              search.change({
                ...search.view,
                limit: visible.length + defaultArchive.limit,
              })
            }
          >
            显示更多（还有 {rows.length - visible.length} 条）
          </button>
        )}
      </div>
    </>
  );
}
