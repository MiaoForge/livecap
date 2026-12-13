import { expect, it } from "vitest";
import {
  countAreas,
  filterTerms,
  hasChineseHeadword,
  type Term,
} from "./termBrowser";

const base = {
  term: "Pipeline",
  translation: "流水线",
  meaning: "将操作划分为多个阶段",
  sourceUrls: [],
};
const entries: Term[] = [
  { ...base, coverageArea: "体系结构", example: "The CPU pipeline stalls." },
  {
    ...base,
    term: "Release pipeline",
    coverageArea: "软件工程",
    aliases: ["CI/CD"],
  },
  { ...base, term: "Stage" },
];

it("groups related terms by topic and retains older ungrouped entries", () => {
  expect([...countAreas(entries)]).toEqual([
    ["体系结构", 1],
    ["软件工程", 1],
    ["", 1],
  ]);
  expect(filterTerms(entries, null, "pipeline")).toHaveLength(2);
  expect(filterTerms(entries, "软件工程", "pipeline")).toEqual([entries[1]]);
  expect(filterTerms(entries, "", "")).toEqual([entries[2]]);
});

it("combines topic filtering with examples, aliases and topic search", () => {
  expect(filterTerms(entries, null, " cpu ")).toEqual([entries[0]]);
  expect(filterTerms(entries, "软件工程", "CPU")).toEqual([]);
  expect(filterTerms(entries, null, "ci/cd")).toEqual([entries[1]]);
  expect(filterTerms(entries, null, "体系")).toEqual([entries[0]]);
});

it("flags Chinese in headwords independently of captions and aliases", () => {
  const list = [
    { ...base, term: "LLVM 位流", aliases: ["bitstream"] },
    { ...base, term: "抽象语法树", aliases: ["AST"] },
    { ...base, term: "AST", aliases: ["抽象语法树"] },
    ...entries,
  ];
  const flagged = list.filter(hasChineseHeadword);
  expect(flagged).toEqual(list.slice(0, 2));
  expect(filterTerms(flagged, null, "ast")).toEqual([list[1]]);
});
