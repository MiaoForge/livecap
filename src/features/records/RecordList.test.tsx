import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { RecordList } from "./RecordList";

it("distinguishes an empty archive from a title search with no hits", () => {
  const props = {
    onStart: vi.fn(),
    open: vi.fn(),
    onDelete: vi.fn(),
    records: [
      {
        id: 1,
        title: "LLVM 评审",
        createdAt: "2026-01-01T10:00:00Z",
        durationMs: 5000,
        status: "complete",
        provider: null,
        error: null,
        usage: null,
        audioAvailable: false,
      },
    ],
  };
  const render = (query: string) =>
    renderToStaticMarkup(
      <RecordList {...props} search={{ query, clear: vi.fn() }} />,
    );
  expect(render(" llvm ")).toContain("LLVM 评审");
  expect(render("absent")).toContain("清除搜索");
  expect(render("absent")).not.toContain("还没有会议记录");
  expect(
    renderToStaticMarkup(<RecordList {...props} records={[]} />),
  ).toContain("还没有会议记录");
});
