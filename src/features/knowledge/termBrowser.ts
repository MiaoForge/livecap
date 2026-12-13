import type { Knowledge } from "../../api/client";

export type Term = Knowledge["entries"][number];

export function hasChineseHeadword(entry: Term) {
  return /[㐀-䶿一-鿿]/u.test(entry.term);
}

export function countAreas(entries: Term[]) {
  const counts = new Map<string, number>();
  for (const { coverageArea } of entries) {
    const area = coverageArea?.trim() || "";
    counts.set(area, (counts.get(area) ?? 0) + 1);
  }
  return counts;
}

export function filterTerms(
  entries: Term[],
  area: string | null,
  query: string,
) {
  const needle = query.trim().toLowerCase();
  if (area === null && !needle) return entries;
  return entries.filter((entry) => {
    if (area !== null && (entry.coverageArea?.trim() || "") !== area)
      return false;
    return (
      !needle ||
      [
        entry.term,
        ...(entry.aliases ?? []),
        entry.translation,
        entry.meaning,
        entry.coverageArea,
        entry.example,
      ].some((value) => value?.toLowerCase().includes(needle))
    );
  });
}
