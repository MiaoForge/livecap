import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { RecordOverview, recordOverview, timelineText } from "./RecordOverview";

const record = {
  title: "周会",
  durationMs: 60000,
  notes: "# 周会\n## 结论\n- 周一发布 [S1]\n## 测试\n- 测试详情",
  timeline: [
    { startMs: 0, title: "发布", summary: "确定日期", details: ["周一上线"] },
    { startMs: null, title: "分工", summary: "确定负责人", details: [] },
  ],
};

it("keeps a short overview distinct from minutes and timeline", () => {
  const overview = recordOverview(
    record,
    [{ speaker: "1" }, { speaker: "1" }, { speaker: " " }, { speaker: "2" }],
    false,
  );
  const html = renderToStaticMarkup(
    <RecordOverview
      overview={overview}
      sourceTimes={[12000]}
      listen={vi.fn()}
      hasNotes
      onMinutes={vi.fn()}
    />,
  );
  expect(html).toContain("周一发布");
  expect(html).toContain("00:12");
  expect(html).toContain('aria-label="回听 00:00 发布"');
  expect(html).toContain("分工");
  expect(html).not.toContain("测试详情");
  expect(overview.text).toContain("已识别发言人 2");
  expect(overview.text).toContain("原文段落 4");
  expect(overview.text).not.toContain("确定日期");
  expect(overview.text).not.toContain("测试详情");
  expect(timelineText(record.timeline)).toContain(
    "00:00 发布\n确定日期\n- 周一上线",
  );
});

it("omits stale speaker counts and keeps legacy notes brief", () => {
  const legacy = { ...record, notes: "一\n二\n三\n四", timeline: [] };
  const overview = recordOverview(legacy, [{ speaker: "1" }], true);
  expect(overview.stats).toEqual([["时长", "01:00"]]);
  expect(overview.points).toBe("- 一\n- 二\n- 三");
  expect(
    recordOverview(
      { ...legacy, notes: "开场。" + "正文".repeat(200) },
      [],
      true,
    ).points,
  ).toBe("- 开场。");
});

it("offers minutes without inventing topics or timestamps", () => {
  const overview = recordOverview(
    { ...record, durationMs: 0, notes: "", timeline: [] },
    [],
    true,
  );
  const html = renderToStaticMarkup(
    <RecordOverview
      overview={overview}
      sourceTimes={undefined}
      hasNotes={false}
      onMinutes={vi.fn()}
    />,
  );
  expect(overview.text).toBe(record.title);
  expect(html).toContain("前往整理纪要");
  expect(html).not.toContain("回听");
});
