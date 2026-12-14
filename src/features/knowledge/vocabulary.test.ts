import { expect, it } from "vitest";
import { additions, conflicts, stale, hitCount } from "./vocabulary";

it("merges TXT and JSON without replacing existing terms", () => {
  expect(additions(["LLVM"], " llvm\r\n C++\nC++\n", false)).toEqual(["C++"]);
  expect(additions([], JSON.stringify(["MLIR", "mlir"]), true)).toEqual([
    "MLIR",
  ]);
  for (const bad of ["[1]", '["<x>"]', "{}", '["abc\\ndef"]'])
    expect(() => additions([], bad, true)).toThrow();
  expect(() => additions(Array(100).fill("a"), "b", false)).toThrow();
});

it("surfaces ambiguous aliases only for different translations", () => {
  const entry = {
    term: "Syntax tree",
    aliases: ["AST"],
    translation: "树",
    meaning: "",
    sourceUrls: [],
  };
  expect(conflicts([entry, entry])).toEqual([]);
  expect(
    conflicts([entry, { ...entry, term: "ast", translation: "其他" }]),
  ).toEqual([["ast", new Set(["树", "其他"])]]);
});
it("counts matched original segments and flags aging sources", () => {
  expect(hitCount("AST", ["last", "AST ast", "更新AST。"])).toBe(2);
  expect(hitCount("C++", ["C++", "CC", "C++Builder"])).toBe(1);
  expect(stale("2026-01-01", Date.parse("2026-04-01"))).toBe(true);
  expect(stale("2026-01-02", Date.parse("2026-04-01"))).toBe(false);
});
