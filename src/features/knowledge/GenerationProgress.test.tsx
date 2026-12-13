import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { GenerationProgress } from "./GenerationProgress";
import { startTrace, recordProgress, finishTrace } from "./generationTrace";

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
  expect(html).toContain("4 个链接 · 9 条术语");
  expect(html).toContain("术语预览");
  expect(html).toContain("isca.example.org");
  expect(html).not.toContain('<details class="generation-log" open');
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

it("keeps topic details after earlier events leave the activity log", () => {
  const progress = {
    stage: "researching",
    completed: 0,
    total: 2,
    area: "OSDI",
  } as const;
  let trace = recordProgress(
    start,
    { ...progress, activity: { kind: "searched", query: "storage systems" } },
    2000,
  );
  trace = recordProgress(
    trace,
    { ...progress, activity: { kind: "read", site: "usenix.org" } },
    3000,
  );
  for (let i = 0; i < 90; i++) {
    trace = recordProgress(
      trace,
      {
        ...progress,
        area: "ISCA",
        activity: { kind: "read", site: "sigarch.org" },
      },
      4000 + i,
    );
  }
  expect(trace.log).toHaveLength(80);
  expect(trace.byArea.get("OSDI")?.query).toBe("storage systems");
  expect(trace.byArea.get("OSDI")?.sites).toEqual(["usenix.org"]);
  expect(trace.byArea.get("ISCA")?.sites).toEqual(["sigarch.org"]);
});

it("shows only saved examples and sources once saving succeeds", () => {
  const planned = recordProgress(
    start,
    { ...start.progress, activity: { kind: "plan", areas: ["IR", "AST"] } },
    2000,
  );
  const provisional = recordProgress(
    planned,
    {
      stage: "extracting",
      area: "IR",
      completed: 1,
      total: 2,
      activity: { kind: "terms", count: 3, examples: ["Temporary · 临时"] },
    },
    3000,
  );
  const trace = finishTrace(
    provisional,
    {
      domain: "编程",
      focus: "LLVM / Clang",
      enabled: true,
      updatedAt: "2026-12-14",
      entries: [
        {
          term: "IR",
          coverageArea: "IR",
          translation: "中间表示",
          meaning: "中间表示",
          sourceUrls: ["https://llvm.org/docs"],
        },
      ],
      sources: [{ url: "https://llvm.org/docs", title: "LLVM" }],
      usage: {
        webSearchCalls: 0,
        inputTokens: 1,
        cachedInputTokens: 0,
        outputTokens: 2,
        estimatedUsd: null,
        incomplete: true,
      },
    },
    5000,
  );
  const html = renderToStaticMarkup(
    <GenerationProgress
      trace={trace}
      model="gpt-6-luna"
      domain="编程"
      focus="LLVM / Clang"
      openTerms={() => {}}
    />,
  );
  const overview = html.split("<details")[0];
  expect(overview).toContain("已保存到知识空间");
  expect(overview).toContain("已收录 1 条术语");
  expect(overview).toContain("无独立词条");
  expect(overview).toContain("中间表示");
  expect(overview).toContain("llvm.org");
  expect(overview).not.toContain("Temporary");
  expect(overview).not.toContain("取消生成");
  expect(provisional.terms).toBe(3);
});

it("distinguishes document batches, supplemental searches and saving", () => {
  const planned = recordProgress(
    start,
    {
      ...start.progress,
      activity: { kind: "plan", areas: ["IR", "AST"] },
    },
    2000,
  );
  const render = (progress: typeof start.progress) =>
    renderToStaticMarkup(
      <GenerationProgress
        trace={recordProgress(planned, progress, 3000)}
        domain="编程"
        focus="LLVM / Clang"
        model="gpt-6-luna"
        cancel={() => {}}
      />,
    );
  const batch = { area: "IR", completed: 1, total: 3 };
  expect(render({ ...batch, stage: "reading-documents" })).toContain(
    "1/3 份文档",
  );
  expect(render({ ...batch, stage: "extracting-documents" })).toContain(
    "1/3 批正文",
  );
  expect(render({ ...batch, stage: "supplementing" })).toContain(
    "补充检索缺失主题",
  );
  const saving = render({ ...batch, stage: "saving", area: null });
  expect(saving).toMatch(/<button disabled="">取消生成/);
  expect(saving).not.toContain("已保存到知识空间");
});

it("shows whole source rows and pending term validation", () => {
  const planned = recordProgress(
    start,
    {
      ...start.progress,
      activity: { kind: "plan", areas: ["体系结构"] },
    },
    2000,
  );
  const topic = {
    stage: "researching",
    area: "体系结构",
    completed: 0,
    total: 1,
  } as const;
  const searched = recordProgress(
    planned,
    {
      ...topic,
      activity: { kind: "searched", query: "site:gem5.org MESI" },
    },
    3000,
  );
  const sources = recordProgress(
    searched,
    {
      ...topic,
      completed: 1,
      activity: {
        kind: "sources",
        count: 16,
        calls: 1,
        sites: Array.from({ length: 16 }, (_, i) => `site${i}.org`),
      },
    },
    4000,
  );
  const trace = recordProgress(
    sources,
    {
      ...topic,
      stage: "extracting",
      activity: { kind: "writing", characters: 1280 },
    },
    5000,
  );
  const html = renderToStaticMarkup(
    <GenerationProgress
      domain="科研"
      focus="体系结构"
      model="gpt-6-luna"
      trace={trace}
    />,
  );
  const panel = html.split("<details")[0];
  expect(panel).toContain("本主题来源 · 16 个网站");
  expect(panel).toContain("展开其余 8 个");
  expect(panel).toContain("site7.org");
  expect(panel).not.toContain("site8.org");
  expect(panel).toContain("已接收 1280 个字符");
  expect(panel).not.toContain("已提取 0 条");
  expect(panel).not.toContain("site:gem5.org MESI");
  expect(html).toContain("site:gem5.org MESI");
});
