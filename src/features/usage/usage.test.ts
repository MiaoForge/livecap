import { expect, it } from "vitest";
import { groupUsage } from "./usage";

function row(year: number, month: number, day: number, hour: number) {
  const createdAt = new Date(year, month, day, hour, 30).toISOString();
  return { createdAt, id: createdAt, title: "Meeting", durationMs: 60000 };
}

it.each([
  [2, 8],
  [10, 1],
])("uses local days across month %i clock changes", (month, day) => {
  const today = new Date(2026, month, day + 1).getTime();
  const early = row(2026, month, day, 0);
  const late = row(2026, month, day, 23);
  const latest = row(2026, month, day + 1, 0);
  const result = groupUsage(
    [
      early,
      latest,
      row(2026, month, day - 1, 23),
      late,
      row(2026, month, day + 2, 0),
      { ...early, createdAt: "invalid" },
    ],
    2,
    today,
  );
  expect(result.events).toEqual([latest, late, early]);
  expect(result.daily[0].records).toEqual([late, early]);
  expect(result.daily[1].records).toEqual([latest]);
  expect(result.minutes).toBe(3);
  expect(result.known).toBe(false);
});
