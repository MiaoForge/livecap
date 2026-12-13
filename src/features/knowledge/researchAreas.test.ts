import { expect, it } from "vitest";
import { domains } from "./focusTopics";
import {
  researchFocus,
  selectedResearchArea,
  venuesFor,
} from "./researchAreas";

it.each([
  ["计算机体系结构", "ISCA"],
  ["系统安全", "USENIX Security"],
  ["软件工程", "ICSE"],
])("offers %s with optional conference scope", (area, venue) => {
  expect(venuesFor(area)).toContain(venue);
  expect(researchFocus(area, "")).toBe(area);
  expect(selectedResearchArea(researchFocus(area, venue))).toMatchObject({
    area,
    venue,
  });
  expect(selectedResearchArea(area + "（自选课题）")).toBeUndefined();
});

it("gives each research direction its own venue choices", () => {
  const research = domains.find((domain) => domain.name === "科研")!;
  const topics = research.groups.flatMap((group) => group.topics);
  expect(new Set(topics).size).toBe(topics.length);
  for (const topic of topics) {
    expect(venuesFor(topic)?.length).toBeGreaterThanOrEqual(2);
  }
});
