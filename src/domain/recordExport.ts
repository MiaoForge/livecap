import type { CaptionSegment } from "./captions";
import { timedSentences } from "./recordSentences";

function stamp(ms: number, vtt: boolean) {
  const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return (
    [pad(ms / 3600000), pad((ms / 60000) % 60), pad((ms / 1000) % 60)].join(
      ":",
    ) +
    (vtt ? "." : ",") +
    String(ms % 1000).padStart(3, "0")
  );
}

export function subtitles(items: CaptionSegment[], format: "srt" | "vtt") {
  const vtt = format === "vtt";
  const cues = items
    .flatMap(({ text, speaker, startMs, endMs }) =>
      timedSentences(text, startMs, endMs).flatMap((part) => {
        if (part.startMs == null || part.endMs == null || !part.text.trim())
          return [];
        const start = Math.max(0, Math.round(part.startMs));
        const end = Math.max(start + 1, Math.round(part.endMs));
        const content = ((speaker ? speaker + "：" : "") + part.text.trim())
          .replace(/\s+/g, " ")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        return [{ start, end, content }];
      }),
    )
    .sort((a, b) => a.start - b.start);
  if (!cues.length) return "";
  return (
    (vtt ? "WEBVTT\n\n" : "") +
    cues
      .map(
        ({ start, end, content }, i) =>
          (vtt ? "" : i + 1 + "\n") +
          stamp(start, vtt) +
          " --> " +
          stamp(end, vtt) +
          "\n" +
          content,
      )
      .join("\n\n") +
    "\n"
  );
}

export function markdown(title: string, notes: string, transcript: string) {
  return (
    [
      "# " + title,
      notes.trim() && "## 会议纪要\n\n" + notes,
      transcript.trim() &&
        "## 转写\n\n" +
          transcript
            .split("\n")
            .map((line) => "    " + line)
            .join("\n"),
    ]
      .filter(Boolean)
      .join("\n\n") + "\n"
  );
}
