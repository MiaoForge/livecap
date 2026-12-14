import { expect, it } from "vitest";
import { markdown, subtitles } from "./recordExport";

const cue = {
  id: "a",
  revision: 1,
  lane: "original" as const,
  speaker: "Lin",
  text: "<hello> & bye",
  startMs: 3600123,
  endMs: 3601000,
};
it("sorts and escapes timed captions, skipping untimed rows", () => {
  const text = subtitles(
    [
      cue,
      { ...cue, startMs: 100, endMs: 250 },
      { ...cue, text: "missing", endMs: undefined },
    ],
    "srt",
  );
  expect(text).toMatch(/^1\n00:00:00,100 --> 00:00:00,250/);
  expect(text).toContain("01:00:00,123");
  expect(text).toContain("Lin：&lt;hello&gt;");
  expect(text).not.toContain("missing");
  expect(subtitles([{ ...cue, endMs: 0 }], "vtt")).toBe("");
});
it("writes WebVTT and separates raw text from Markdown notes", () => {
  expect(subtitles([{ ...cue, text: "你好" }], "vtt")).toBe(
    "WEBVTT\n\n01:00:00.123 --> 01:00:01.000\nLin：你好\n",
  );
  expect(markdown("A", "**B**", "# C")).toBe(
    "# A\n\n## 会议纪要\n\n**B**\n\n## 转写\n\n    # C\n",
  );
});
