import { Fragment, memo, useState } from "react";
import type { ReactNode } from "react";
import type { RecordDiagram } from "../api/client";
import { comparisonBars, placeFigures } from "../domain/noteFigures";
import { MeetingDiagram } from "./MeetingDiagram";
import { time } from "../lib/format";

export type NoteBlock =
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "bullet"; text: string }
  | { kind: "paragraph"; text: string };

export type NoteSection = {
  title: string | null;
  blocks: NoteBlock[];
};

const splitCells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());

export function parseNotesDocument(text: string): NoteSection[] {
  const lines = text.split("\n");
  const sections: NoteSection[] = [];
  let title: string | null = null;
  let blocks: NoteBlock[] = [];

  const flush = () => {
    if (title !== null || blocks.length > 0) {
      sections.push({ title, blocks });
      title = null;
      blocks = [];
    }
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }
    if (line.startsWith("|") && lines[i + 1]?.match(/^\s*\|?[\s:|-]+\|\s*$/)) {
      const head = splitCells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|"))
        rows.push(splitCells(lines[i++]));
      blocks.push({ kind: "table", head, rows });
      continue;
    }
    if (/^#{1,6}\s/.test(line)) {
      flush();
      title = line.replace(/^#+\s/, "");
    } else if (/^[-*]\s/.test(line)) {
      blocks.push({ kind: "bullet", text: line.slice(2) });
    } else {
      blocks.push({ kind: "paragraph", text: line });
    }
    i++;
  }
  flush();
  return sections;
}

type NotesProps = {
  text: string;
  seek?: (ms: number) => void;
  seekLabel?: string;
  sourceTimes?: readonly (number | null)[];
  diagram?: RecordDiagram | null;
  plain?: boolean;
};

type Reference = { label: string; ms?: number; source: string };

function CitationGroup({
  references,
  seek,
  seekLabel,
}: {
  seekLabel: string;
  references: Reference[];
  seek?: NotesProps["seek"];
}) {
  const [expanded, setExpanded] = useState(false);
  const [first, ...rest] = references;
  const link = (reference: Reference) =>
    reference.ms != null && seek ? (
      <button
        type="button"
        className="note-citation"
        aria-label={`${seekLabel} ${reference.label}（来源 ${reference.source}）`}
        onClick={() => seek(reference.ms!)}
      >
        {reference.label}
      </button>
    ) : (
      reference.label
    );
  return (
    <span className="note-citation-group">
      {link(first)}
      {!!rest.length && (
        <button
          type="button"
          className="note-citation-more"
          aria-expanded={expanded}
          aria-label={
            expanded ? "收起其他来源" : `查看另外 ${rest.length} 个来源`
          }
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "收起" : `+${rest.length}`}
        </button>
      )}
      {expanded &&
        rest.map((reference, i) => <span key={i}>{link(reference)}</span>)}
    </span>
  );
}

export const NotesDocument = memo(function NotesDocument({
  text,
  seek,
  seekLabel = "回听",
  sourceTimes,
  diagram,
  plain = false,
}: NotesProps) {
  function timestamp(label: string, ms: number, key: number, source?: string) {
    return seek ? (
      <button
        key={key}
        type="button"
        className="note-citation"
        aria-label={
          source
            ? `${seekLabel} ${label}（来源 ${source}）`
            : `${seekLabel} ${label}`
        }
        onClick={() => seek(ms)}
      >
        {label}
      </button>
    ) : (
      label
    );
  }
  function inline(value: string): ReactNode[] {
    const tokens = plain
      ? /((?:\[S\d+\](?:[ \t]+\[?\b\d{1,3}:\d{2}\b\]?)?(?:[ \t]*(?=\[S\d+\]))?)+|\[?\b\d{1,3}:\d{2}\b\]?)/g
      : /(\*\*[^*]+\*\*|(?:\[S\d+\](?:[ \t]+\[?\b\d{1,3}:\d{2}\b\]?)?(?:[ \t]*(?=\[S\d+\]))?)+|\[?\b\d{1,3}:\d{2}\b\]?)/g;
    return value.split(tokens).map((part, i) => {
      if (!plain && part.startsWith("**") && part.endsWith("**"))
        return <strong key={i}>{inline(part.slice(2, -2))}</strong>;
      if (/^\[S\d+\]/.test(part)) {
        const references = Array.from(part.matchAll(/\[S(\d+)\]/g), (match) => {
          const ms = sourceTimes?.[Number(match[1]) - 1] ?? undefined;
          return {
            label: ms == null ? match[0] : time(ms),
            ms,
            source: "S" + match[1],
          };
        });
        return references.some((reference) => reference.ms != null) ? (
          <CitationGroup
            key={i}
            references={references}
            seek={seek}
            seekLabel={seekLabel}
          />
        ) : (
          part
        );
      }
      const clock = part.match(/^\[?(\d{1,3}):(\d{2})\]?$/);
      return clock
        ? timestamp(part, (Number(clock[1]) * 60 + Number(clock[2])) * 1000, i)
        : part;
    });
  }
  if (plain) return <pre className="record-plain-note">{inline(text)}</pre>;
  const sections = parseNotesDocument(text);
  if (diagram && !sections.length) sections.push({ title: null, blocks: [] });
  const figures =
    diagram &&
    placeFigures(
      diagram,
      sections.map(({ title, blocks }) =>
        [
          title,
          ...blocks.flatMap((block) =>
            block.kind === "table"
              ? [...block.head, ...block.rows.flat()]
              : [block.text],
          ),
        ].join(" "),
      ),
      sourceTimes,
    );
  let number = 0;
  return (
    <div className="native-note">
      {sections.map((section, sectionIndex) => (
        <Fragment key={sectionIndex}>
          <section
            className={
              "note-section " +
              (sectionIndex === 0 && section.title
                ? "note-summary-section"
                : "")
            }
          >
            {section.title && <h3>{inline(section.title)}</h3>}
            {section.blocks.map((block, blockIndex) => {
              if (block.kind === "table") {
                const bars = block.head.map((_, j) =>
                  comparisonBars(block.rows, j),
                );
                return (
                  <table key={blockIndex}>
                    <thead>
                      <tr>
                        {block.head.map((cell, k) => (
                          <th key={k}>{inline(cell)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {block.rows.map((row, k) => (
                        <tr key={k}>
                          {row.map((cell, j) => (
                            <td key={j}>
                              {inline(cell)}
                              {bars[j] && (
                                <span
                                  className="note-comparison"
                                  aria-hidden="true"
                                >
                                  <span style={{ width: bars[j][k] + "%" }} />
                                </span>
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              }
              if (block.kind === "bullet") {
                return (
                  <div className="note-bullet" key={blockIndex}>
                    <span>•</span>
                    <p>{inline(block.text)}</p>
                  </div>
                );
              }
              return <p key={blockIndex}>{inline(block.text)}</p>;
            })}
          </section>
          {figures?.[sectionIndex].map(({ group, matched }, i) => (
            <MeetingDiagram
              key={i}
              diagram={group}
              title={
                "图 " +
                ++number +
                " · " +
                ((matched &&
                  section.title?.replace(/\[S\d+\]|\*\*/g, "").trim()) ||
                  "内容关系")
              }
              seek={seek}
              seekLabel={seekLabel}
            />
          ))}
        </Fragment>
      ))}
    </div>
  );
});
