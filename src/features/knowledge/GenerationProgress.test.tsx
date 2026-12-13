import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { GenerationProgress } from "./GenerationProgress";
import { startTrace, recordProgress } from "./generationTrace";

const start = startTrace(
  { stage: "planning", completed: 0, total: 1, area: null },
  1000,
);

it("shows the plan, observed searches, deduplicated sites and sampled terms", () => {
  const topic = {
    stage: "researching",
    area: "缓存一致性",
    completed: 0,
    total: 4,
  } as const;
  let trace = recordProgress(
    start,
    {
      ...start.progress,
      activity: { kind: "plan", areas: ["缓存一致性", "指令流水线"] },
    },
    2000,
  );
  trace = recordProgress(
    trace,
    { ...topic, activity: { kind: "searched", query: "ISCA coherence" } },
    3000,
  );
  for (const completed of [1, 2]) {
    trace = recordProgress(
      trace,
      {
        ...topic,
        completed,
        activity: {
          kind: "sources",
          count: 2,
          calls: 3,
          sites: ["isca.example.org"],
        },
      },
      4000,
    );
  }
  trace = recordProgress(
    trace,
    {
      ...topic,
      stage: "extracting",
      completed: 1,
      activity: { kind: "terms", count: 9, examples: ["Cache · 缓存"] },
    },
    5000,
  );
  const html = renderToStaticMarkup(
    <GenerationProgress
      domain="科研"
      focus="ISCA"
      model="gpt-6-luna"
      trace={trace}
      cancelling={false}
      cancel={() => {}}
    />,
  );
  expect(html).toContain("ISCA coherence");
  expect(html).toContain("指令流水线");
  expect(html).toContain("1 个来源网站");
  expect(html).toContain("6 次网页工具调用");
  expect(html).toContain("已提取 9 条");
  expect(html).toContain("缓存一致性 · 4 个链接 · 9 条术语");
  expect(html).toContain("Cache · 缓存");
  expect(html).toContain("取消生成");
});

it("bounds the log while keeping accumulated totals", () => {
  let trace = start;
  for (let i = 1; i <= 101; i++) {
    trace = recordProgress(
      trace,
      {
        stage: "extracting-documents",
        area: "IR",
        completed: i,
        total: 101,
        activity: { kind: "terms", count: 2, examples: [] },
      },
      i * 1000,
    );
  }
  expect(trace.log.length).toBeLessThan(101);
  expect(trace.terms).toBe(202);
  expect(trace.byArea.get("IR")?.terms).toBe(202);
  expect(trace.log[0].time).toBe(101000);
});

it("updates the latest writing event without burying search activity", () => {
  const progress = {
    stage: "researching",
    area: "OSDI",
    completed: 0,
    total: 4,
  } as const;
  let trace = recordProgress(
    start,
    { ...progress, activity: { kind: "read", site: "usenix.org" } },
    3000,
  );
  for (const characters of [1, 512, 1024]) {
    trace = recordProgress(
      trace,
      { ...progress, activity: { kind: "writing", characters } },
      5000,
    );
  }
  expect(trace.sites.has("usenix.org")).toBe(true);
  expect(trace.log[0].detail).toContain("1024");
  expect(trace.log[1].detail).toBe("usenix.org");
});
