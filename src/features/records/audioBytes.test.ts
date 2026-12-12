import { expect, it, vi } from "vitest";
import { audioBytes } from "./audioBytes";

it("decodes binary WAV chunks in current and older WebViews", () => {
  const data = "AAH+/w==";
  expect([...audioBytes(data)]).toEqual([0, 1, 254, 255]);
  class LegacyBytes extends Uint8Array {}
  Object.defineProperty(LegacyBytes, "fromBase64", { value: undefined });
  vi.stubGlobal("Uint8Array", LegacyBytes);
  try {
    expect([...audioBytes(data)]).toEqual([0, 1, 254, 255]);
    expect(() => audioBytes("!")).toThrow();
  } finally {
    vi.unstubAllGlobals();
  }
});
