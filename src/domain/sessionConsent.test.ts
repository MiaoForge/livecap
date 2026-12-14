import { expect, it } from "vitest";
import { defaults } from "../api/client";
import { sessionConsent } from "./sessionConsent";

const soniox = { ...defaults, provider: "soniox" as const };

it("discloses separate audio and transcript recipients", () => {
  const { notice, permissions } = sessionConsent(soniox, "meeting", true);
  expect(notice).toContain("麦克风声音发送至 Soniox");
  expect(notice).toContain("转写内容发送至 OpenAI");
  expect(notice).toContain("额外计费");
  expect(permissions.learn).toBe(false);
});

it("does not promise notes or authorize unavailable analysis", () => {
  const { notice, permissions } = sessionConsent(soniox, "meeting", false);
  expect(notice).not.toMatch(/OpenAI|纪要/);
  expect(permissions.live || permissions.archive).toBe(false);
  const titles = sessionConsent(
    { ...soniox, autoGenerateMeetingNotes: false },
    "meeting",
    true,
  );
  expect(titles.notice).toContain("时间线");
  expect(titles.notice).not.toContain("纪要");
});

it("disables all post-meeting work independently of live summaries", () => {
  const { permissions } = sessionConsent(
    { ...defaults, autoAnalyzeMeeting: false, autoLearnMeetingTerms: true },
    "meeting",
    true,
  );
  expect(permissions).toMatchObject({
    live: true,
    archive: false,
    notes: false,
    learn: false,
  });
});

it("never requests meeting permissions for subtitles", () => {
  const { notice, permissions } = sessionConsent(soniox, "subtitle", true);
  expect(notice).not.toMatch(/OpenAI|麦克风|纪要/);
  expect(Object.values(permissions).some(Boolean)).toBe(false);
});
