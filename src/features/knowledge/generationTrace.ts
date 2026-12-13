import type { Knowledge, KnowledgeProgress } from "../../api/client";

export const stageNames = {
  planning: "规划研究范围",
  researching: "检索公开资料",
  supplementing: "补充检索缺失主题",
  extracting: "整理词条与来源",
  saving: "保存到本机",
  "reading-documents": "读取官方文档",
  "extracting-documents": "逐批提取术语",
};

type Update = { time: number; title: string; detail?: string };
export type AreaProgress = {
  links: number;
  terms: number;
  sites: string[];
  query?: string;
  examples: string[];
};

function emptyArea(): AreaProgress {
  return { links: 0, terms: 0, sites: [], examples: [] };
}

export type GenerationTrace = {
  started: number;
  saved?: Pick<Knowledge, "domain" | "focus" | "updatedAt">;
  byArea: Map<string, AreaProgress>;
  progress: KnowledgeProgress;
  areas: string[];
  sites: Set<string>;
  terms: number;
  calls: number;
  log: Update[];
};

function describe({
  stage,
  area,
  activity,
}: KnowledgeProgress): Omit<Update, "time"> {
  switch (activity?.kind) {
    case "plan":
      return { title: "已确定研究范围", detail: activity.areas.join(" · ") };
    case "searching":
      return { title: "正在联网搜索", detail: area ?? undefined };
    case "searched":
      return { title: "已完成搜索", detail: activity.query };
    case "read":
      return { title: "已读取网页", detail: activity.site };
    case "writing":
      return {
        title:
          stage === "planning"
            ? "正在编写研究计划"
            : stage === "extracting"
              ? "正在生成词条"
              : "正在撰写检索摘要",
        detail: [area, `已接收 ${activity.characters} 个字符`]
          .filter(Boolean)
          .join(" · "),
      };
    case "sources":
      return {
        title:
          stage === "reading-documents"
            ? "已读取文档"
            : `已收集 ${activity.count} 个资料链接`,
        detail: [area, ...activity.sites].filter(Boolean).join(" · "),
      };
    case "terms":
      return {
        title: `${area ?? "补充整理"} · 提取 ${activity.count} 条`,
        detail: activity.examples.join("、"),
      };
    case "skipped":
      return {
        title:
          stage === "reading-documents"
            ? "跳过未能读取的文档"
            : "跳过提取失败的批次",
      };
    case "retry":
      return {
        title: `请求暂时失败，正在第 ${activity.attempt} 次重试`,
        detail: area ?? undefined,
      };
    default:
      return { title: stageNames[stage], detail: area ?? undefined };
  }
}

export function startTrace(
  progress: KnowledgeProgress,
  started: number,
): GenerationTrace {
  return {
    started,
    progress,
    areas: [],
    byArea: new Map(),
    sites: new Set(),
    terms: 0,
    calls: 0,
    log: [{ time: started, ...describe(progress) }],
  };
}

export function recordProgress(
  old: GenerationTrace,
  progress: KnowledgeProgress,
  time: number,
): GenerationTrace {
  const { activity } = progress;
  if (
    progress.stage === "planning" &&
    !activity &&
    old.progress.stage === "planning"
  )
    return old;
  const sources = activity?.kind === "sources" ? activity : null;
  const sites = activity?.kind === "read" ? [activity.site] : sources?.sites;
  let byArea = old.byArea;
  if (
    progress.area &&
    (sites || activity?.kind === "terms" || activity?.kind === "searched")
  ) {
    const previous = byArea.get(progress.area) ?? emptyArea();
    const batch = activity?.kind === "terms" ? activity : null;
    byArea = new Map(byArea);
    byArea.set(progress.area, {
      links: previous.links + (sources?.count ?? 0),
      terms: previous.terms + (batch?.count ?? 0),
      query: activity?.kind === "searched" ? activity.query : previous.query,
      sites: sites
        ? [...new Set([...previous.sites, ...sites])]
        : previous.sites,
      examples: batch
        ? [...new Set([...batch.examples, ...previous.examples])].slice(0, 4)
        : previous.examples,
    });
  }
  const replace =
    activity?.kind === "writing" &&
    old.progress.activity?.kind === "writing" &&
    old.progress.stage === progress.stage &&
    old.progress.area === progress.area;
  return {
    ...old,
    byArea,
    progress,
    areas: activity?.kind === "plan" ? activity.areas : old.areas,
    sites: sites ? new Set([...old.sites, ...sites]) : old.sites,
    calls: old.calls + (sources?.calls ?? 0),
    terms: old.terms + (activity?.kind === "terms" ? activity.count : 0),
    log: [
      { time, ...describe(progress) },
      ...old.log.slice(replace ? 1 : 0, replace ? 80 : 79),
    ],
  };
}

export function finishTrace(
  trace: GenerationTrace,
  cache: Knowledge,
  time: number,
): GenerationTrace {
  const { domain, focus, updatedAt, entries, sources } = cache;
  // The saved library can differ from streamed batches after deduplication
  // and supplemental research. Rebuild each preview from the final entries.
  const byArea = new Map<string, AreaProgress>();
  for (const name of trace.areas) {
    byArea.set(name, { ...emptyArea(), query: trace.byArea.get(name)?.query });
  }
  const urls = new Map<string, Set<string>>();
  for (const entry of entries) {
    const name = entry.coverageArea?.trim() || "未分类";
    const topic = byArea.get(name) ?? emptyArea();
    byArea.set(name, topic);
    topic.terms++;
    if (topic.examples.length < 4) {
      topic.examples.push(`${entry.term} · ${entry.translation}`);
    }
    const links = urls.get(name) ?? new Set<string>();
    urls.set(name, links);
    for (const url of entry.sourceUrls) links.add(url);
  }
  for (const [name, topic] of byArea) {
    const links = urls.get(name);
    if (!links) continue;
    topic.links = links.size;
    topic.sites = [...new Set([...links].map((url) => new URL(url).hostname))];
  }
  return {
    ...trace,
    byArea,
    areas: [...byArea.keys()],
    terms: entries.length,
    saved: { domain, focus, updatedAt },
    log: [
      {
        time,
        title: "已保存到本机",
        detail: `${entries.length} 条术语 · ${sources.length} 个资料来源`,
      },
      ...trace.log.slice(0, 79),
    ],
  };
}
