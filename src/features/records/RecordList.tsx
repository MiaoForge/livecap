import { ArrowUpRight, FileText, Trash2 } from "lucide-react";
import type { RecordSummary } from "../../api/client";
import { date, time } from "../../lib/format";

export function RecordList({
  records,
  open,
  onDelete,
  onStart,
}: {
  onStart: () => void;
  onDelete: (record: RecordSummary) => void;
  records: RecordSummary[];
  open: (id: number) => void;
}) {
  return (
    <div className="document-list">
      {records.length ? (
        records.map((r) => (
          <div className="document-row" key={r.id}>
            <button className="document-card" onClick={() => open(r.id)}>
              <div className="document-icon">
                <FileText />
              </div>
              <div className="document-info">
                <div className="document-title">
                  <strong>{r.title}</strong>
                  <span className="document-status">
                    {r.status === "partial" ? "部分记录" : "已保存"}
                  </span>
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
