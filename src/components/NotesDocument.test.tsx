import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NotesDocument, parseNotesDocument } from "./NotesDocument";

describe("parseNotesDocument", () => {
  it("groups headings, paragraphs, bullets, and tables into sections", () => {
    const markdown = [
      "## 核心结论",
      "- 确认切换到新接口 [S1]",
      "",
      "### 方案对比",
      "| 方案 | 延迟 |",
      "| --- | --- |",
      "| A | 120ms |",
      "| B | 80ms |",
      "",
      "补充说明。",
    ].join("\n");

    const sections = parseNotesDocument(markdown);
    expect(sections).toEqual([
      {
        title: "核心结论",
        blocks: [{ kind: "bullet", text: "确认切换到新接口 [S1]" }],
      },
      {
        title: "方案对比",
        blocks: [
          {
            kind: "table",
            head: ["方案", "延迟"],
            rows: [
              ["A", "120ms"],
              ["B", "80ms"],
            ],
          },
          { kind: "paragraph", text: "补充说明。" },
        ],
      },
    ]);
  });

  it("handles leading content before any heading", () => {
    const sections = parseNotesDocument("开场摘要\n\n## 议题一\n正文");
    expect(sections).toHaveLength(2);
    expect(sections[0]).toEqual({
      title: null,
      blocks: [{ kind: "paragraph", text: "开场摘要" }],
    });
  });
});

describe("NotesDocument", () => {
  it("renders summary section, bold text, and clickable citations", () => {
    const html = renderToStaticMarkup(
      <NotesDocument
        text={"## 结论\n- **重要**决定 [S1]"}
        sourceTimes={[65_000]}
        seek={() => {}}
      />,
    );
    expect(html).toContain("note-summary-section");
    expect(html).toContain("<strong>重要</strong>");
    expect(html).toContain("01:05");
  });

  it("renders plain mode without markdown formatting", () => {
    const html = renderToStaticMarkup(
      <NotesDocument text="**原文** [S1]" plain />,
    );
    expect(html).toContain("record-plain-note");
    expect(html).toContain("**原文**");
  });
});

const diagram = {
  nodes: [
    { id: "a", label: "原料", startMs: 0, sourceId: 1 },
    { id: "b", label: "加工", startMs: 1000, sourceId: 2 },
    { id: "c", label: "包装", startMs: null, sourceId: 3 },
    { id: "d", label: "运输", startMs: null, sourceId: 4 },
  ],
  edges: [
    { from: "c", to: "d", label: "发货" },
    { from: "a", to: "b", label: "投入" },
  ],
};

it("places independent illustrations beside their cited topics", () => {
  const text =
    "## 结论\n完成 [S1]\n## 生产\n第一步 [S1] [S2]\n## 物流\n第二步 [S3] [S4]";
  const html = renderToStaticMarkup(
    <NotesDocument text={text} diagram={diagram} seek={() => {}} />,
  );
  expect(html.indexOf("第一步")).toBeLessThan(html.indexOf("图 1 · 生产"));
  expect(html.indexOf("图 1 · 生产")).toBeLessThan(html.indexOf("第二步"));
  expect(html).toContain("图 2 · 物流");
  expect(html).toContain('aria-label="回听 00:00 原料"');
  expect(html).not.toContain("回听 00:00 运输");
  expect(html).not.toContain("NaN");
  const plain = renderToStaticMarkup(
    <NotesDocument text={text} diagram={diagram} plain />,
  );
  expect(plain).not.toContain("<figure");
  expect(plain).toContain(text);
});

it("places legacy diagrams and keeps unmatched groups", () => {
  const legacy = {
    ...diagram,
    nodes: diagram.nodes.map(({ id, label, startMs }) => ({
      id,
      label,
      startMs,
    })),
  };
  const html = renderToStaticMarkup(
    <NotesDocument
      text={"## A\n[S2]\n## B\nOther"}
      diagram={legacy}
      sourceTimes={[null, 0]}
    />,
  );
  expect(html).toContain("图 1 · A");
  expect(html).toContain("图 2 · 内容关系");
  expect(html).not.toContain('role="button"');
  expect(
    renderToStaticMarkup(<NotesDocument text="" diagram={legacy} />),
  ).toContain("投入");
});

it("adds proportional bars only to comparable table columns", () => {
  const html = renderToStaticMarkup(
    <NotesDocument
      text={[
        "|方案|延迟|大小|成功率|",
        "|---|---|---|---|",
        "|A|10 ms|2 GB|80%|",
        "|B|40 ms [S1]|10 MB|90%|",
      ].join("\n")}
    />,
  );
  expect(html.match(/class="note-comparison"/g)).toHaveLength(4);
  expect(html).toContain("width:25%");
  expect(html).toContain("width:80%");
  expect(html).toContain("10 MB");
});
