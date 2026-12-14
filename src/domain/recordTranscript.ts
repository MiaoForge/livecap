import type { CaptionSegment, CaptionState } from "./captions";
import { exportCaptions } from "./captions";
import { time } from "../lib/format";

type Edits = Record<string, { text: string; speaker?: string }>;

// Paragraph edits store a timestamped source-only snapshot for analysis.
// Keep this format stable so older saves can be distinguished from a later
// free-form correction, which can coexist with the old paragraph edits.
export function correctedSource(originals: CaptionSegment[], edits: Edits) {
  return originals
    .map((segment) => {
      const edit = edits[segment.id];
      const speaker = (edit?.speaker ?? segment.speaker) || "发言者";
      const body = edit?.text ?? segment.text;
      return `[${time(segment.startMs ?? 0)}] ${speaker}：${body}`;
    })
    .join("\n");
}

// Each non-empty line is one AI source, including multiline corrections.
export function correctedTimes(originals: CaptionSegment[], edits: Edits) {
  return originals.flatMap((segment) => {
    const text = edits[segment.id]?.text ?? segment.text;
    return text
      .split("\n")
      .filter((line, index) => !index || line.trim())
      .map(() => segment.startMs ?? null);
  });
}

export function recordTranscript(
  state: CaptionState,
  edits: Edits | undefined,
  saved: string | null | undefined,
  legacy: string | null,
) {
  const confirmed = edits
    ? state.confirmed.map((segment) => {
        const edit = edits[segment.id];
        return edit ? { ...segment, ...edit } : segment;
      })
    : state.confirmed;
  const originals = confirmed.filter((segment) => segment.lane === "original");
  const translations = confirmed.filter(
    (segment) => segment.lane === "translation",
  );
  const snapshot =
    saved != null && edits && Object.keys(edits).length
      ? correctedSource(originals, edits)
      : undefined;
  const plainText =
    legacy != null ||
    (saved != null &&
      saved !== snapshot &&
      !matchesOlderSave(state, edits, saved));
  let transcript: string;
  if (plainText) {
    transcript = saved ?? legacy ?? "";
  } else if (snapshot != null) {
    const translated = exportCaptions({ ...state, confirmed: translations });
    transcript = [snapshot, translated].filter(Boolean).join("\n\n");
  } else {
    transcript = exportCaptions({ ...state, confirmed });
  }
  return { originals, translations, plainText, transcript };
}

function matchesOlderSave(
  state: CaptionState,
  edits: Edits | undefined,
  saved: string,
) {
  // Older saves retained the previous speaker in the snapshot when the
  // user cleared a name. Keep those records seekable too.
  if (!edits || !Object.values(edits).some((edit) => edit.speaker === ""))
    return false;
  const previous = state.confirmed.filter((item) => item.lane === "original");
  const priorEdits = Object.fromEntries(
    Object.entries(edits).map(([id, edit]) => [
      id,
      { ...edit, speaker: edit.speaker || undefined },
    ]),
  );
  return saved === correctedSource(previous, priorEdits);
}
