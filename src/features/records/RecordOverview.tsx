import { memo } from "react";
import type { RecordDetail, TimelinePoint } from "../../api/client";
import type { CaptionSegment } from "../../domain/captions";
import {
  NotesDocument,
  parseNotesDocument,
} from "../../components/NotesDocument";
import { time } from "../../lib/format";

// Generated minutes start with conclusions. Older or manually edited notes
// may have no headings. Keep complete points and their source references.
function highlights(notes: string) {
  const points: string[] = [];
  let length = 0;
  for (const section of parseNotesDocument(notes)) {
    for (const block of section.blocks) {
      if (block.kind === "table") continue;
      if (points.length === 3) break;
      if (length + block.text.length > 300) {
        if (!points.length && block.kind === "paragraph") {
          const lead = block.text.match(
            /^.{1,280}?[。！？!?]|^.{1,280}?\.(?=\s)/u,
          );
          if (lead) points.push("- " + lead[0]);
        }
        break;
      }
      points.push("- " + block.text);
      length += block.text.length;
    }
    if (points.length || section.blocks.length) break;
  }
  return points.join("\n");
}

export function recordOverview(
  record: Pick<RecordDetail, "durationMs" | "title" | "notes" | "timeline">,
  originals: readonly Pick<CaptionSegment, "speaker">[],
  plainText: boolean,
) {
  const stats: [string, string][] = [];
  if (record.durationMs > 0) stats.push(["时长", time(record.durationMs)]);
  if (!plainText && originals.length) {
    const speakers = new Set<string>();
    for (const segment of originals) {
      const name = segment.speaker?.trim();
      if (name) speakers.add(name);
    }
    if (speakers.size) stats.push(["已识别发言人", String(speakers.size)]);
    stats.push(["原文段落", String(originals.length)]);
  }
  const topics = record.timeline ?? [];
  if (topics.length) stats.push(["议题", String(topics.length)]);
  const points = highlights(record.notes);
  const text = [
    record.title,
    stats.map(([label, value]) => label + " " + value).join(" · "),
    points && "要点速览\n" + points,
    topics.length ? "议题索引\n" + timelineText(topics, false) : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { stats, points, topics, text };
}

export function timelineText(points: TimelinePoint[], details = true) {
  return points
    .map((point) => {
      const stamp = point.startMs == null ? "" : time(point.startMs) + " ";
      const title = stamp + point.title;
      return details
        ? [title, point.summary, ...point.details.map((s) => "- " + s)].join(
            "\n",
          )
        : title;
    })
    .join(details ? "\n\n" : "\n");
}

type Props = {
  overview: ReturnType<typeof recordOverview>;
  sourceTimes: RecordDetail["noteSources"];
  listen?: (ms: number) => void;
  hasNotes: boolean;
  onMinutes: () => void;
};

export const RecordOverview = memo(function RecordOverview({
  overview: { stats, points, topics },
  sourceTimes,
  listen,
  hasNotes,
  onMinutes,
}: Props) {
  return (
    <section className="record-overview" aria-label="会话概览">
      {!!stats.length && (
        <dl>
          {stats.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {points && (
        <NotesDocument
          text={"## 要点速览\n" + points}
          sourceTimes={sourceTimes}
          seek={listen}
        />
      )}
      {!!topics.length && (
        <>
          <h3>议题索引</h3>
          <ol>
            {topics.map(({ startMs, title }, i) => (
              <li key={i}>
                {listen && startMs != null ? (
                  <button
                    className="note-citation"
                    onClick={() => listen(startMs)}
                    aria-label={"回听 " + time(startMs) + " " + title}
                  >
                    {time(startMs)}
                  </button>
                ) : (
                  <span>{startMs == null ? i + 1 : time(startMs)}</span>
                )}
                <strong>{title}</strong>
              </li>
            ))}
          </ol>
        </>
      )}
      {!points && !topics.length && (
        <p>
          {hasNotes
            ? "请在纪要中查看完整内容。"
            : "整理纪要后，这里会显示要点和议题。"}
        </p>
      )}
      <button className="ghost small" onClick={onMinutes}>
        {hasNotes ? "查看完整纪要" : "前往整理纪要"} →
      </button>
    </section>
  );
});
