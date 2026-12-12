import { expect, it } from "vitest";
import type { CaptionSegment } from "./captions";
import { searchRecord, searchRecordText } from "./recordSearch";

const originals: CaptionSegment[] = [
  { id: "a", lane: "original", text: "Earlier", revision: 1 },
  { id: "b", lane: "original", text: "Next", revision: 1 },
];
const translations: CaptionSegment[] = [
  {
    id: "c",
    lane: "translation",
    text: "下一句",
    revision: 1,
    externalTranslation: { sessionId: "s", sourceSegmentId: "b", revision: 1 },
  },
  { id: "d", lane: "translation", text: "独立译文", revision: 1 },
];

it("searches visible lanes and preserves audio indexes after filtering", () => {
  const find = (query: string) =>
    searchRecord(originals, translations, "both", query);
  expect(find("  neXT ")).toEqual(find("下一句"));
  expect(find("下一句").rows).toEqual([
    { source: originals[1], translation: translations[0], index: 1 },
  ]);
  expect(
    searchRecord(originals, translations, "original", "下一句").rows,
  ).toEqual([]);
  expect(
    searchRecord(originals, translations, "translation", "Next").rows,
  ).toEqual([]);
  expect(find("独立")).toEqual({ rows: [], independent: [translations[1]] });
});

it("keeps independent translations without empty cards", () => {
  const result = searchRecord(originals, translations, "translation", "");
  expect(result.rows).toHaveLength(1);
  expect(result.independent).toEqual([translations[1]]);
});

it("filters corrected and legacy text by line", () => {
  const text = "First\nSecond\nThird";
  expect(searchRecordText(text, " secoND ")).toBe("Second");
  expect(searchRecordText(text, "  ")).toBe(text);
  expect(searchRecordText(text, "absent")).toBe("");
});
