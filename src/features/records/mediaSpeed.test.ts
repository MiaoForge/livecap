import { expect, it } from "vitest";
import { setMediaSpeed } from "./mediaSpeed";

it.each(["preservesPitch", "webkitPreservesPitch"])(
  "enables %s when switching speed",
  (control) => {
    const media = { [control]: false, playbackRate: 1 };
    expect(setMediaSpeed(media, 1.5)).toBe(true);
    expect(media[control]).toBe(true);
    expect(media.playbackRate).toBe(1.5);
  },
);

it("uses PCM for variable speed when pitch control is unavailable", () => {
  const media = { playbackRate: 1 };
  expect(setMediaSpeed(media, 1)).toBe(true);
  expect(setMediaSpeed(media, 0.75)).toBe(false);
  expect(media.playbackRate).toBe(1);
});
