import { describe, expect, it } from "vitest";
import {
  captionSurfaceStyle,
  formatError,
  isActiveSessionStatus,
  money,
  sessionStatusLabel,
  time,
} from "./format";

describe("format helpers", () => {
  it("formats currency with extra precision for sub-cent values", () => {
    expect(money(null)).toBe("—");
    expect(money(undefined)).toBe("—");
    expect(money(0)).toBe("$0.00");
    expect(money(0.0025)).toBe("$0.0025");
    expect(money(1.234)).toBe("$1.23");
  });

  it("formats milliseconds into mm:ss", () => {
    expect(time(0)).toBe("00:00");
    expect(time(65_000)).toBe("01:05");
    expect(time(3_661_000)).toBe("61:01");
  });

  it("formats unknown errors safely", () => {
    expect(formatError(new Error("network down"))).toBe("network down");
    expect(formatError("plain error")).toBe("plain error");
  });

  it("classifies active session statuses and labels", () => {
    expect(isActiveSessionStatus("listening")).toBe(true);
    expect(isActiveSessionStatus("paused")).toBe(true);
    expect(isActiveSessionStatus("idle")).toBe(false);
    expect(isActiveSessionStatus("error")).toBe(false);
    expect(sessionStatusLabel("listening")).toBe("收音中");
    expect(sessionStatusLabel("custom")).toBe("custom");
  });

  it("builds caption surface style for dark and light themes", () => {
    expect(
      captionSurfaceStyle({
        captionTheme: "dark",
        captionOpacity: 0.85,
        fontSize: 24,
      }),
    ).toMatchObject({ background: "rgba(22, 27, 24, 0.85)" });
    expect(
      captionSurfaceStyle({
        captionTheme: "light",
        captionOpacity: 0.9,
        fontSize: 20,
      }),
    ).toMatchObject({ background: "rgba(250, 250, 249, 0.9)" });
  });
});
