export interface TranscriptToken {
  text: string;
  is_final: boolean;
  speaker?: string;
  translation_status?: "none" | "original" | "translation";
  start_ms?: number;
  end_ms?: number;
  language?: string;
  source_language?: string;
  translation_source?: "soniox" | "openai";
  source_segment_id?: string;
  revision?: number;
}

export interface TranscriptFrame {
  tokens: readonly TranscriptToken[];
  finished: boolean;
  session_id: string;
}

type CaptionLane = "original" | "translation";

interface TranslationKey {
  sessionId: string;
  sourceSegmentId: string;
  revision: number;
}

export interface CaptionSegment {
  id: string;
  revision: number;
  lane: CaptionLane;
  speaker?: string;
  text: string;
  startMs?: number;
  endMs?: number;
  language?: string;
  providerItemId?: string;
  providerRevision?: number;
  translationSettled?: boolean;
  externalTranslation?: TranslationKey & { edited?: boolean };
}

export interface CaptionState {
  historyLimit?: number;
  sessionId: string;
  confirmed: CaptionSegment[];
  drafts: CaptionSegment[];
  speakerNames: Record<string, string>;
  droppedSegments: number;
  nextId: number;
  open: Partial<Record<CaptionLane, string>>;
  emptyFinalItems: string[];
  finished: boolean;
}

export const HISTORY_LIMIT = 500;
const SEGMENT_LENGTH = 280;
const SEGMENT_GAP_MS = 1500;

export function createCaptionState(historyLimit = HISTORY_LIMIT): CaptionState {
  return {
    historyLimit,
    sessionId: crypto.randomUUID(),
    confirmed: [],
    drafts: [],
    speakerNames: {},
    droppedSegments: 0,
    nextId: 1,
    open: {},
    emptyFinalItems: [],
    finished: false,
  };
}

export function applyCaptionFrame(
  state: CaptionState,
  frame: TranscriptFrame,
): CaptionState {
  if (frame.session_id !== state.sessionId || state.finished) return state;
  const next = applyCaptionTokens(state, frame.tokens);
  return frame.finished
    ? { ...clearCaptionDrafts(next), finished: true }
    : next;
}

export function applyCaptionTokens(
  state: CaptionState,
  tokens: readonly TranscriptToken[],
): CaptionState {
  return reduceTokens(state, tokens);
}

// Replay owns its history. Defer translation insertion until the end so
// late results never shift source indexes or change segment IDs used by edits.
interface ReplayIndex {
  sources: Map<string, number>;
  translations: Map<string, CaptionSegment>;
}

export function replayCaptionFrames(frames: readonly TranscriptFrame[]) {
  let state = createCaptionState(Number.MAX_SAFE_INTEGER);
  if (!frames.length) return state;
  state.sessionId = frames[0].session_id;
  const index: ReplayIndex = { sources: new Map(), translations: new Map() };
  for (const frame of frames) {
    if (frame.session_id !== state.sessionId) continue;
    state = reduceTokens(state, frame.tokens, index);
    if (frame.finished) {
      state = { ...clearCaptionDrafts(state), finished: true };
      break;
    }
  }
  if (index.translations.size) {
    state.confirmed = state.confirmed.flatMap((source) => {
      const target = index.translations.get(source.id);
      return target ? [source, target] : [source];
    });
  }
  return state;
}

function reduceTokens(
  state: CaptionState,
  tokens: readonly TranscriptToken[],
  replay?: ReplayIndex,
): CaptionState {
  let confirmed = state.confirmed;
  function writableHistory() {
    if (!replay && confirmed === state.confirmed) confirmed = confirmed.slice();
    return confirmed;
  }
  // Soniox replaces its whole draft snapshot. Keyed OpenAI updates replace one item.
  const drafts = state.drafts.filter(
    ({ providerItemId }) => providerItemId !== undefined,
  );
  const open = { ...state.open };
  const openDrafts: Partial<Record<CaptionLane, string>> = {};
  let nextId = state.nextId;
  let emptyFinalItems = state.emptyFinalItems;

  for (const token of tokens) {
    const lane =
      token.translation_status === "translation" ? "translation" : "original";
    const itemId = token.source_segment_id;
    if (itemId) {
      const revision = token.revision;
      if (
        revision === undefined ||
        !Number.isSafeInteger(revision) ||
        revision < 1 ||
        emptyFinalItems.includes(itemId)
      )
        continue;
      const sourceIndex = replay
        ? (replay.sources.get(itemId) ?? -1)
        : confirmed.findIndex(
            (segment) =>
              segment.lane === "original" && segment.providerItemId === itemId,
          );
      const source = confirmed[sourceIndex];
      const draftIndex = drafts.findIndex(
        (draft) => draft.providerItemId === itemId && draft.lane === lane,
      );
      const draft = drafts[draftIndex];

      if (lane === "translation") {
        if (
          source &&
          (source.revision !== source.providerRevision ||
            source.translationSettled ||
            (!replay &&
              confirmed.some(
                ({ externalTranslation }) =>
                  externalTranslation?.sourceSegmentId === source.id,
              )))
        )
          continue;
        if (token.is_final) {
          if (!source || revision !== source.providerRevision) continue;
          if (draftIndex >= 0) drafts.splice(draftIndex, 1);
          writableHistory()[sourceIndex] = {
            ...source,
            translationSettled: true,
          };
          if (token.text.trim()) {
            const target: CaptionSegment = {
              id: `segment-${nextId++}`,
              revision: 1,
              lane,
              text: token.text,
              speaker: source.speaker,
              language: token.language,
              externalTranslation: {
                sessionId: state.sessionId,
                sourceSegmentId: source.id,
                revision,
              },
            };
            if (replay) replay.translations.set(source.id, target);
            else confirmed.splice(sourceIndex + 1, 0, target);
          }
          continue;
        }
        const sourceDraft = drafts.find(
          (segment) =>
            segment.providerItemId === itemId && segment.lane === "original",
        );
        // A usable draft may have been requested before the latest source delta.
        const latestDraftRevision = source
          ? source.revision - 1
          : (sourceDraft?.revision ?? 0);
        if (
          revision > latestDraftRevision ||
          revision <= (draft?.revision ?? 0)
        )
          continue;
      } else {
        if (source || revision < (draft?.revision ?? 0)) continue;
        if (token.is_final) {
          if (draftIndex >= 0) drafts.splice(draftIndex, 1);
          if (token.text.trim()) {
            replay?.sources.set(itemId, confirmed.length);
            writableHistory().push({
              id: `segment-${nextId++}`,
              revision,
              lane,
              text: token.text,
              providerItemId: itemId,
              providerRevision: revision,
              speaker: token.speaker,
              language: token.language,
              startMs: token.start_ms,
              endMs: token.end_ms,
            });
          } else {
            const targetIndex = drafts.findIndex(
              (segment) => segment.providerItemId === itemId,
            );
            if (targetIndex >= 0) drafts.splice(targetIndex, 1);
            emptyFinalItems = [...emptyFinalItems, itemId].slice(
              -HISTORY_LIMIT,
            );
          }
          continue;
        }
        if (revision === draft?.revision) continue;
      }
      if (token.text.trim()) {
        const nextDraft: CaptionSegment = {
          id: `draft-item-${lane}-${itemId}`,
          revision,
          lane,
          text: token.text,
          providerItemId: itemId,
          speaker: token.speaker,
          language: token.language,
        };
        if (draftIndex < 0) drafts.push(nextDraft);
        else drafts[draftIndex] = nextDraft;
      }
      continue;
    }

    // Soniox supplies no alignment IDs or timestamps for translated tokens.
    // Keep each lane in its own sequence and retain only explicit speaker labels.
    if (token.text === "<end>" || token.text === "<fin>") {
      if (token.is_final) {
        delete open.original;
        delete open.translation;
      }
      continue;
    }
    if (!token.text) continue;

    const segments = token.is_final ? writableHistory() : drafts;
    const openSegments = token.is_final ? open : openDrafts;
    const openId = openSegments[lane];
    let index = openId ? segments.length - 1 : -1;
    while (index >= 0 && segments[index].id !== openId) index--;
    const previous = segments[index];
    const gap =
      token.start_ms !== undefined && previous?.endMs !== undefined
        ? token.start_ms - previous.endMs
        : 0;

    if (
      previous &&
      previous.speaker === token.speaker &&
      previous.language === token.language &&
      gap <= SEGMENT_GAP_MS &&
      previous.text.length < SEGMENT_LENGTH
    ) {
      segments[index] = {
        ...previous,
        revision: previous.revision + 1,
        text: previous.text + token.text,
        endMs: token.end_ms ?? previous.endMs,
      };
      continue;
    }

    const id = token.is_final
      ? `segment-${nextId++}`
      : `draft-${drafts.length}`;
    segments.push({
      id,
      revision: 1,
      lane,
      text: token.text,
      speaker: token.speaker,
      language: token.language,
      startMs: token.start_ms,
      endMs: token.end_ms,
    });
    openSegments[lane] = id;
  }

  const dropped = Math.max(
    0,
    confirmed.length - (state.historyLimit ?? HISTORY_LIMIT),
  );
  return {
    ...state,
    confirmed: dropped ? confirmed.slice(dropped) : confirmed,
    drafts: drafts.filter(({ text }) => text.trim()).slice(-HISTORY_LIMIT),
    open,
    nextId,
    emptyFinalItems,
    droppedSegments: state.droppedSegments + dropped,
  };
}

export function clearCaptionDrafts(state: CaptionState): CaptionState {
  return { ...state, drafts: [], open: {} };
}

export function speakerLabel(state: CaptionState, speaker?: string): string {
  if (!speaker) return "说话人未识别";
  return state.speakerNames[speaker] ?? `说话人 ${speaker}`;
}

export function exportCaptions(state: CaptionState): string {
  const sections = (["original", "translation"] as const).map((lane) => {
    const lines = state.confirmed
      .filter((segment) => segment.lane === lane && segment.text.trim())
      .map(
        (segment) =>
          `${speakerLabel(state, segment.speaker)}  ${segment.text.trim()}`,
      );
    if (lines.length === 0) return "";
    return [lane === "original" ? "原文" : "译文", ...lines].join("\n");
  });
  if (state.droppedSegments)
    sections.unshift(
      `本次导出仅含保留的字幕。较早的 ${state.droppedSegments} 段已移除。`,
    );
  return sections.filter(Boolean).join("\n\n");
}
