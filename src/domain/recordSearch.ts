import type { CaptionSegment } from "./captions";

export type RecordLanguage = "original" | "both" | "translation";

export function searchRecord(
  originals: CaptionSegment[],
  translations: CaptionSegment[],
  language: RecordLanguage,
  query: string,
) {
  const needle = query.trim().toLowerCase();
  const matches = (text: string) =>
    !needle || text.toLowerCase().includes(needle);
  const bySource = new Map<string, CaptionSegment>();
  const byItem = new Map<string, CaptionSegment>();
  for (const target of translations) {
    if (target.externalTranslation)
      bySource.set(target.externalTranslation.sourceSegmentId, target);
    if (target.providerItemId) byItem.set(target.providerItemId, target);
  }

  const paired = new Set<CaptionSegment>();
  const rows = originals.flatMap((source, index) => {
    const translation =
      bySource.get(source.id) ??
      (source.providerItemId ? byItem.get(source.providerItemId) : undefined);
    if (translation) paired.add(translation);
    if (
      (language !== "translation" && matches(source.text)) ||
      (language !== "original" && translation && matches(translation.text))
    )
      return [{ source, index, translation }];
    return [];
  });
  const independent =
    language === "original"
      ? []
      : translations.filter(
          (target) => !paired.has(target) && matches(target.text),
        );
  return { rows, independent };
}

export function searchRecordText(text: string, query: string) {
  const needle = query.trim().toLowerCase();
  return needle
    ? text
        .split("\n")
        .filter((line) => line.toLowerCase().includes(needle))
        .join("\n")
    : text;
}
