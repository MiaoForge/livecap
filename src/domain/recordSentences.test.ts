import { expect, it } from "vitest";
import { createPlaybackIndex, timedSentences } from "./recordSentences";

it("keeps estimated sentences inside the recorded paragraph and preserves the text", () => {
  const text = "Short one. This is a substantially longer second sentence.";
  const result = timedSentences(text, 6000, 21000);
  expect(result).toHaveLength(2);
  expect(result.map((sentence) => sentence.text).join("")).toBe(text);
  expect(result[0].startMs).toBe(6000);
  expect(result[0].endMs).toBe(result[1].startMs);
  expect(result[1].endMs).toBe(21000);
  expect(result[1].startMs).toBeLessThan(13500);
  expect(timedSentences(text)[0].startMs).toBeUndefined();
});

it("follows overlapping speech in transcript order across seeks", () => {
  const find = createPlaybackIndex([
    { startMs: 0, endMs: 100 },
    { startMs: 35, endMs: 45 },
    { startMs: 20, endMs: 40 },
    { startMs: 20, endMs: 25 },
    { startMs: 110, endMs: 130 },
    { startMs: 35 },
    { endMs: 80 },
    { startMs: 45, endMs: 42 },
  ]);
  expect([0, 20, 25, 35, 40, 45, 100, 110, 130, 36, -1].map(find)).toEqual([
    0, 3, 2, 2, 1, 0, -1, 4, -1, 2, -1,
  ]);
  expect(createPlaybackIndex([])(0)).toBe(-1);
});
