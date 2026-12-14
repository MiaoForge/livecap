import { expect, it } from "vitest";
import { createCaptionState } from "./captions";
import {
  correctedTimes,
  correctedSource,
  recordTranscript,
} from "./recordTranscript";

function recording() {
  const state = createCaptionState();
  state.confirmed = [
    {
      id: "s1",
      revision: 1,
      lane: "original",
      speaker: "1",
      text: "Hello",
      startMs: 65000,
    },
    { id: "t1", revision: 1, lane: "translation", text: "您好" },
  ];
  return state;
}

it("exports both corrected lanes and keeps analysis source-only", () => {
  const state = recording();
  const edits = {
    s1: { speaker: "Lin", text: "Hi" },
    t1: { text: "你好" },
  };
  const saved = correctedSource([state.confirmed[0]], edits);
  expect(saved).toBe("[01:05] Lin：Hi");
  const result = recordTranscript(state, edits, saved, null);
  expect(result.plainText).toBe(false);
  expect(result.transcript).toBe("[01:05] Lin：Hi\n\n译文\n说话人未识别  你好");
  expect(result.originals[0].startMs).toBe(65000);
  expect(result.translations[0].text).toBe("你好");
  expect(state.confirmed[0].text).toBe("Hello");
});

it("retains translations after correcting only the speaker", () => {
  const state = recording();
  const edits = { s1: { speaker: "", text: "Hello" } };
  const saved = correctedSource([state.confirmed[0]], edits);
  expect(saved).toBe("[01:05] 发言者：Hello");
  const older = recordTranscript(state, edits, "[01:05] 1：Hello", null);
  expect(older.plainText).toBe(false);
  expect(older.transcript).toContain(saved);
  expect(recordTranscript(state, edits, saved, null).transcript).toContain(
    "您好",
  );
});

it("honors a later full correction even with older paragraph edits", () => {
  const state = recording();
  const edits = { s1: { text: "Edited" } };
  expect(recordTranscript(state, edits, "Rewritten", null)).toMatchObject({
    plainText: true,
    transcript: "Rewritten",
  });
  expect(recordTranscript(state, undefined, "", "Legacy text")).toMatchObject({
    plainText: true,
    transcript: "",
  });
  expect(recordTranscript(state, undefined, null, "Legacy text")).toMatchObject(
    {
      plainText: true,
      transcript: "Legacy text",
    },
  );
});

it("keeps exact source times through multiline paragraph corrections", () => {
  const first = recording().confirmed[0];
  const times = correctedTimes(
    [
      { ...first, startMs: 65042 },
      { ...first, id: "later", startMs: undefined },
    ],
    { s1: { text: "first\n\nsecond" } },
  );
  expect(times).toEqual([65042, 65042, null]);
});
