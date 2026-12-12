import { expect, it } from "vitest";
import { createTimeStretch } from "./timeStretch";

function tone(rate: number, frequency: number, frames: number) {
  return Float32Array.from({ length: frames }, (_, i) =>
    Math.sin((2 * Math.PI * frequency * i) / rate),
  );
}

it.each([0.75, 1, 1.25, 1.5, 2])(
  "keeps a voice-range tone at its original pitch at %sx",
  (speed) => {
    const rate = 24000;
    const frequency = 217;
    const input = tone(rate, frequency, rate * 6 + 17);
    const stretch = createTimeStretch(rate, speed);
    let length = 0;
    let crossings = 0;
    let previous = 0;
    let largestJump = 0;
    for (let from = 0; from < input.length; from += rate * 2) {
      const end = from + rate * 2;
      const chunk = stretch(input.subarray(from, end), end >= input.length);
      for (const sample of chunk) {
        if (previous <= 0 && sample > 0) crossings++;
        largestJump = Math.max(largestJump, Math.abs(sample - previous));
        previous = sample;
      }
      length += chunk.length;
    }
    expect(length).toBe(Math.round(input.length / speed));
    expect(Math.abs((crossings * rate) / length - frequency)).toBeLessThan(1);
    expect(largestJump).toBeLessThan(0.1);
  },
);

it("matches a single pass across uneven reads and a short tail", () => {
  const rate = 16000;
  const input = tone(rate, 131, 64003);
  const expected = createTimeStretch(rate, 1.5)(input, true);
  const stretch = createTimeStretch(rate, 1.5);
  const output = new Float32Array(expected.length);
  let offset = 0;
  for (const [from, to] of [
    [0, 113],
    [113, 31999],
    [31999, 64000],
    [64000, 64003],
  ]) {
    const part = stretch(input.subarray(from, to), to === input.length);
    output.set(part, offset);
    offset += part.length;
  }
  expect(offset).toBe(expected.length);
  expect(output.every((value, i) => value === expected[i])).toBe(true);
});

it("preserves silence and handles a one-sample final read", () => {
  const stretch = createTimeStretch(48000, 0.75);
  const result = stretch(new Float32Array(48000), true);
  expect(result).toHaveLength(64000);
  expect(result.every((value) => value === 0)).toBe(true);
  const tiny = createTimeStretch(24000, 2)(Float32Array.of(0.5), true);
  expect([...tiny]).toEqual([0.5]);
});

it("crossfades the last partial fragment at slow speed", () => {
  const input = tone(24000, 143, 2196);
  const output = createTimeStretch(24000, 0.75)(input, true);
  expect(output.length).toBe(2928);
  for (let i = 1; i < output.length; i++) {
    expect(Math.abs(output[i] - output[i - 1])).toBeLessThan(0.06);
  }
});
