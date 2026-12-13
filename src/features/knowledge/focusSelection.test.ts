import { expect, it } from "vitest";
import { focusSelection } from "./focusSelection";

it("combines presets consistently without losing manual topics", () => {
  const custom = focusSelection("编程", "图算法; 图算法\n动态规划");
  const both = focusSelection("编程", custom.toggle("LLVM / Clang")).toggle(
    "Go 并发编程",
  );
  expect(both).toBe("Go 并发编程；LLVM / Clang；图算法；动态规划");
  expect(focusSelection("编程", both).toggle("Go 并发编程")).toBe(
    "LLVM / Clang；图算法；动态规划",
  );
});

it("keeps conferences separate when changing or removing a research area", () => {
  const select = (draft: string) => focusSelection("科研", draft);
  const a = select("软件工程（ICSE）").toggle("计算机体系结构");
  const b = select(a).setVenue("计算机体系结构", "ISCA");
  expect(b).toBe("计算机体系结构（ISCA）；软件工程（ICSE）");
  expect(select(b).setVenue("软件工程", "")).toBe(
    "计算机体系结构（ISCA）；软件工程",
  );
  expect(select(b).toggle("计算机体系结构")).toBe("软件工程（ICSE）");
});
