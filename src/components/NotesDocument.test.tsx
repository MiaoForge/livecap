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
