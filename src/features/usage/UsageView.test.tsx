import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UsageView } from "./UsageView";

describe("UsageView", () => {
  it("keeps the date range and hides empty charts and tables", () => {
    const html = renderToStaticMarkup(<UsageView records={[]} />);
    expect(html).toContain("这段时间还没有用量记录");
    expect(html).toContain("用量统计时间范围");
    expect(html).not.toContain("使用趋势");
    expect(html).not.toContain("<table");
  });

  it("renders session and knowledge usage rows with totals", () => {
    const now = new Date().toISOString();
    const html = renderToStaticMarkup(
      <UsageView
        records={[
          {
            id: "meeting-1",
            title: "编译器评审",
            createdAt: now,
            durationMs: 3_720_000,
            usage: {
              session_id: "s1",
              provider: "openai",
              audio_ms: 3_720_000,
              input_tokens: 50,
              output_tokens: 1_500_000,
              estimated_usd: 0.15,
              transcription_usd: 0.05,
              translation_usd: 0.06,
              analysis_usd: 0.04,
              incomplete: false,
            },
          },
          {
            id: "knowledge-1",
            title: "LLVM 术语库",
            createdAt: now,
            durationMs: 0,
            knowledge: {
              inputTokens: 200_000,
              cachedInputTokens: 0,
              outputTokens: 50_000,
              webSearchCalls: 4,
              estimatedUsd: 0.05,
              incomplete: false,
            },
          },
        ]}
      />,
    );
    expect(html).toContain("编译器评审");
    expect(html).toContain("1:02:00");
    expect(html).toContain("LLVM 术语库");
    expect(html).toContain("$0.20");
    expect(html).toContain("&lt;0.0001 M");
    expect(html).toContain("4 次");
    expect(html).not.toContain("NaN");
  });
});
