import { ArrowUpRight, FileText, Trash2 } from "lucide-react";
import type { RecordSummary } from "../../api/client";
import { date, time } from "../../lib/format";

export function RecordList({
  records,
  search,
  open,
  onDelete,
  onStart,
}: {
  search?: { query: string; clear: () => void };
  onStart: () => void;
  onDelete: (record: RecordSummary) => void;
  records: RecordSummary[];
  open: (id: number) => void;
}) {
  const needle = search?.query.trim().toLowerCase();
  const visible = needle
    ? records.filter((r) => r.title.toLowerCase().includes(needle))
    : records;
  return (
    <div className="document-list">
      {visible.length ? (
        visible.map((r) => (
          <div className="document-row" key={r.id}>
            <button className="document-card" onClick={() => open(r.id)}>
              <div className="document-icon">
                <FileText />
              </div>
              <div className="document-info">
                <div className="document-title">
                  <strong>{r.title}</strong>
                  {r.status === "partial" && (
                    <span className="document-status">部分记录</span>
                  )}
                </div>
                <small>
                  {date(r.createdAt)} · {time(r.durationMs)} ·{" "}
                  {r.audioAvailable ? "含录音" : "文字记录"}
                </small>
              </div>
              <span className="document-arrow">
                <ArrowUpRight />
              </span>
            </button>
            <button
              className="record-delete"
              aria-label={`删除记录：${r.title}`}
              title="删除记录"
              onClick={() => onDelete(r)}
            >
              <Trash2 />
            </button>
          </div>
        ))
      ) : records.length && search ? (
        <div className="records-empty">
          <FileText />
          <h2 role="status">没有匹配的会议记录</h2>
          <button className="primary" onClick={search.clear}>
            清除搜索
          </button>
        </div>
      ) : (
        <div className="records-empty">
          <FileText />
          <h2>还没有会议记录</h2>
          <p>结束一次会议翻译后，录音、原文、译文与纪要会显示在这里。</p>
          <button className="primary" onClick={onStart}>
            开始会议
          </button>
        </div>
      )}
    </div>
  );
}
