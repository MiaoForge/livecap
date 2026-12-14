import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { RecordList, defaultArchive } from "./RecordList";

it("distinguishes an empty archive from a title search with no hits", () => {
  const props = {
    onStart: vi.fn(),
    open: vi.fn(),
    onDelete: vi.fn(),
    records: [
      {
        id: 1,
        title: "LLVM 评审",
        analysisState: "interrupted" as const,
        createdAt: "2026-01-01T10:00:00Z",
        durationMs: 5000,
        status: "complete",
        audioAvailable: false,
      },
    ],
  };
  const render = (query: string) =>
    renderToStaticMarkup(
      <RecordList
        {...props}
        search={{ view: { ...defaultArchive, query }, change: vi.fn() }}
      />,
    );
  expect(render(" llvm ")).toContain("LLVM 评审");
  expect(render(" llvm ")).toContain("整理中断");
  expect(render("absent")).toContain("清除搜索");
  expect(render("absent")).not.toContain("还没有会议记录");
  expect(
    renderToStaticMarkup(<RecordList {...props} records={[]} />),
  ).toContain("还没有会议记录");
});

it("applies search and filters before sorting and limiting rows", () => {
  const records = Array.from({ length: 205 }, (_, i) => ({
    id: i + 1,
    title: "Review #" + (i + 1) + "!",
    createdAt: "2026-01-01T10:00:00Z",
    durationMs: i * 60000,
    status: i === 204 ? "partial" : "complete",
    audioAvailable: i % 2 === 0,
  }));
  const render = (patch: Partial<typeof defaultArchive>) =>
    renderToStaticMarkup(
      <RecordList
        records={records}
        onStart={vi.fn()}
        onDelete={vi.fn()}
        open={vi.fn()}
        search={{ view: { ...defaultArchive, ...patch }, change: vi.fn() }}
      />,
    );
  expect(render({})).toContain("还有 165 条");
  expect(render({})).not.toContain("Review #205!");
  const oldest = render({ order: "oldest", limit: 1 });
  expect(oldest).toContain("Review #205!");
  expect(oldest).toContain("3:24:00");
  const longest = render({ order: "longest", kind: "仅文字", limit: 1 });
  expect(longest).toContain("Review #204!");
  expect(longest).not.toContain("Review #205!");
  expect(render({ query: "review #205", kind: "含录音" })).toContain(
    "Review #205!",
  );
  expect(render({ kind: "部分记录" })).not.toContain("Review #204!");
  expect(records[0].id).toBe(1);
});

it("hides the meeting shortcut while another session owns the mode", () => {
  const props = { records: [], open: vi.fn(), onDelete: vi.fn() };
  expect(renderToStaticMarkup(<RecordList {...props} />)).not.toContain(
    "开始会议",
  );
  expect(
    renderToStaticMarkup(<RecordList {...props} onStart={vi.fn()} />),
  ).toContain("开始会议");
});
