import type { CaptionSegment, CaptionState } from "./captions";

export type SessionLine = {
  segment: CaptionSegment;
  draft: boolean;
  sourceId?: string;
};

export function selectSessionTranscript(
  captions: CaptionState,
  targetLanguage: string,
) {
  const entries: SessionLine[] = [
    ...captions.confirmed.map((segment) => ({ segment, draft: false })),
    ...captions.drafts.map((segment) => ({ segment, draft: true })),
  ];
  const originals: SessionLine[] = entries.filter(
    ({ segment }) => segment.lane === "original",
  );
  const sourceById = new Map<string, CaptionSegment>();
  const sourceByItem = new Map<string, CaptionSegment>();
  for (const { segment } of originals) {
    sourceById.set(segment.id, segment);
    if (segment.providerItemId && !sourceByItem.has(segment.providerItemId))
      sourceByItem.set(segment.providerItemId, segment);
  }

  const linked = new Map<string, SessionLine[]>();
  let aligned = true;
  for (const line of entries) {
    const { segment } = line;
    if (segment.lane !== "translation") continue;
    const key = segment.externalTranslation;
    const original = key
      ? key.sessionId === captions.sessionId
        ? sourceById.get(key.sourceSegmentId)
        : undefined
      : segment.providerItemId
        ? sourceByItem.get(segment.providerItemId)
        : undefined;
    if (!original) {
      aligned = false;
      continue;
    }
    line.sourceId = original.id;
    line.segment = {
      ...segment,
      speaker: segment.speaker ?? original.speaker,
      startMs: segment.startMs ?? original.startMs,
    };
    const group = linked.get(original.id);
    if (group) group.push(line);
    else linked.set(original.id, [line]);
  }

  // Keep independent provider lanes in arrival order. Aligned translations
  // follow speech order even when network responses arrive out of order.
  const translations: SessionLine[] = [];
  for (const line of entries) {
    const { segment } = line;
    if (segment.lane === "translation") {
      if (!aligned) translations.push(line);
      continue;
    }
    const group = linked.get(segment.id);
    if (group) {
      if (aligned) translations.push(...group);
    } else if (segment.language === targetLanguage) {
      translations.push({ ...line, sourceId: segment.id });
    }
  }
  return { originals, translations };
}
