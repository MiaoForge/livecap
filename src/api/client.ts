import { invoke, isTauri } from "@tauri-apps/api/core";
import type { TranscriptFrame } from "../domain/captions";
export { date, money, time } from "../lib/format";
export const desktop = isTauri();
export type Provider = "openai" | "soniox";
export const textModels = {
  "gpt-6-luna": "GPT-6 Luna",
  "gpt-6.1-terra": "GPT-6.1 Terra",
  "gpt-6.2-sol": "GPT-6.2 Sol",
  "gpt-6.3-astra": "GPT-6.3 Astra",
} as const;
export type TextModel = keyof typeof textModels;
export type Settings = {
  translationModel: TextModel;
  analysisModel: TextModel;
  knowledgeModel: TextModel;
  terms: string[];
  model: string;
  provider: Provider;
  fontSize: number;
  alwaysOnTop: boolean;
  targetLanguage: string;
  meetingMicrophone: boolean;
  captionMode: "both" | "translation" | "original";
  translationFirst: boolean;
  captionTheme: "dark" | "light";
  captionOpacity: number;
  onboardingComplete: boolean;
  autoLearnMeetingTerms: boolean;
  autoAnalyzeMeeting: boolean;
  autoGenerateMeetingNotes: boolean;
  liveMeetingSummary: boolean;
};
export type Usage = {
  session_id: string;
  provider: Provider;
  audio_ms: number;
  input_tokens: number;
  output_tokens: number;
  estimated_usd: number | null;
  transcription_usd: number | null;
  translation_usd: number | null;
  analysis_usd?: number | null;
  incomplete: boolean;
};
export const analysisLabels = {
  saved: "已有纪要",
  running: "整理中",
  interrupted: "整理中断",
  failed: "整理失败",
  provisional: "会中摘要",
  complete: "已整理",
  timeline: "时间线已生成",
  stale: "原文已更新",
} as const;
export type RecordSummary = {
  analysisState?: keyof typeof analysisLabels | null;
  id: number;
  title: string;
  createdAt: string;
  durationMs: number;
  status: string;
  audioAvailable: boolean;
};
export type RecordDiagram = {
  nodes: {
    id: string;
    label: string;
    startMs: number | null;
    sourceId?: number;
  }[];
  edges: { from: string; to: string; label: string }[];
};
export type TimelinePoint = {
  startMs: number | null;
  title: string;
  summary: string;
  details: string[];
};
export type RecordDraft = {
  notes?: string | null;
  transcriptText?: string | null;
};
export type RecordDetail = RecordSummary & {
  draft?: RecordDraft | null;
  provider: Provider | null;
  error: string | null;
  usage: Usage | null;
  notes: string;
  targetLanguage?: string | null;
  timeline?: TimelinePoint[];
  noteSources?: (number | null)[];
  diagram?: RecordDiagram | null;
  transcriptEvents: TranscriptFrame[];
  legacyContent: string | null;
  transcriptText?: string | null;
  segmentEdits?: Record<string, { text: string; speaker?: string }>;
};
export type LiveSummary = {
  sessionId: string;
  phase: "waiting" | "updating" | "ready" | "error" | "unavailable" | "stopped";
  revision: number;
  error: string | null;
  content: {
    title: string;
    notes: string;
    timeline: TimelinePoint[];
    diagram: RecordDiagram | null;
    sourceTimes: (number | null)[];
    coveredThroughMs: number | null;
    truncated: boolean;
  } | null;
};
export type Knowledge = {
  domain: string;
  focus: string;
  enabled: boolean;
  updatedAt: string;
  entries: {
    term: string;
    aliases?: string[];
    coverageArea?: string;
    example?: string;
    meaning: string;
    translation: string;
    sourceUrls: string[];
  }[];
  sources: { title: string; url: string }[];
  usage: KnowledgeUsage;
};
export type KnowledgeLibrary = { id: string; cache: Knowledge };
export type KnowledgeActivity =
  | { kind: "plan"; areas: string[] }
  | { kind: "searching" | "skipped" }
  | { kind: "writing"; characters: number }
  | { kind: "searched"; query: string }
  | { kind: "read"; site: string }
  | { kind: "sources"; count: number; sites: string[]; calls: number }
  | { kind: "terms"; count: number; examples: string[] }
  | { kind: "retry"; attempt: number };

export type KnowledgeProgress = {
  activity?: KnowledgeActivity | null;
  stage:
    | "planning"
    | "researching"
    | "supplementing"
    | "reading-documents"
    | "extracting-documents"
    | "extracting"
    | "saving";
  area: string | null;
  completed: number;
  total: number;
};
export const defaults: Settings = {
  terms: [],
  model: "stt-rt-v6",
  translationModel: "gpt-6-luna",
  analysisModel: "gpt-6-luna",
  knowledgeModel: "gpt-6-luna",
  provider: "openai",
  fontSize: 24,
  alwaysOnTop: true,
  targetLanguage: "zh",
  meetingMicrophone: true,
  captionMode: "both",
  translationFirst: true,
  captionTheme: "dark",
  captionOpacity: 0.9,
  onboardingComplete: false,
  autoLearnMeetingTerms: false,
  autoAnalyzeMeeting: true,
  autoGenerateMeetingNotes: true,
  liveMeetingSummary: true,
};
export function api<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (!desktop)
    return Promise.reject(new Error("请在桌面客户端中使用此功能。"));
  return invoke<T>(command, args);
}

export type UsageEntry = {
  id: string;
  recordId: number | null;
  mode: "subtitle" | "meeting";
  createdAt: string;
  usage: Usage;
};

export type KnowledgeUsage = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  webSearchCalls: number;
  estimatedUsd: number | null;
  incomplete: boolean;
};
export type KnowledgeUsageEntry = {
  id: number;
  domain: string;
  createdAt: string;
  usage: KnowledgeUsage;
};
