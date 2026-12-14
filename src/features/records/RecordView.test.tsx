import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { TranscriptFrame } from "../../domain/captions";
import { RecordView, type SummaryStatus } from "./RecordView";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string, scheme: string) =>
    scheme + "://localhost/" + path,
  isTauri: () => true,
  invoke: vi.fn(),
}));

function render(
  audioAvailable: boolean,
  transcriptEvents: TranscriptFrame[] = [],
  nativePlayback = false,
  summaryStatus?: SummaryStatus,
  draft?: { notes: string; transcriptText: string },
) {
  return renderToStaticMarkup(
    <RecordView
      nativePlayback={nativePlayback}
      summaryStatus={summaryStatus}
      record={{
        id: 17,
        draft,
        title: "Long meeting",
        createdAt: "2026-01-01T00:00:00Z",
        durationMs: 3600000,
        provider: "openai",
        status: "complete",
        audioAvailable,
        error: null,
        usage: null,
        notes: summaryStatus ? "已有会中摘要" : "",
        transcriptEvents,
        legacyContent: null,
      }}
      onBack={vi.fn()}
      onDelete={vi.fn()}
      onChange={vi.fn()}
      fail={vi.fn()}
    />,
  );
}

it("exposes a seekable local source and download on first render", () => {
  const html = render(true);
  expect(html).toContain('src="recording://localhost/17.wav"');
  expect(html).toContain('preload="metadata"');
  expect(html).toContain("↓ 下载");
  expect(html).toContain('aria-valuetext="0:00:00 / 1:00:00"');
  expect(html).toContain('max="3600000"');
  expect(html).not.toMatch(/aria-label="播放录音"[^>]*disabled/);
  expect(html).not.toMatch(/aria-label="播放进度"[^>]*disabled/);
});

it("omits the stream and download for a text-only record", () => {
  const html = render(false);
  expect(html).not.toContain("<audio");
  expect(html).not.toContain("↓ 下载");
  expect(html).toContain("此记录没有音频");
  expect(html).not.toContain('aria-label="播放进度"');
  expect(html).not.toContain('aria-label="播放速度"');
});

it("marks the current paragraph and sentence only for playable records", () => {
  const events = [
    {
      session_id: "meeting",
      finished: true,
      tokens: [
        { text: "Hello. Next.", is_final: true, start_ms: 0, end_ms: 5000 },
      ],
    },
  ];
  const html = render(true, events);
  expect(html).toContain('class="playing" aria-current="true"');
  expect(html).toContain('class="record-sentence-active">Hello.');
  expect(html).toContain('data-record-sentence="0-1">Next.');
  const textOnly = render(false, events);
  expect(textOnly).toContain("Next.");
  expect(textOnly).not.toContain("record-sentence-active");
  expect(textOnly).not.toContain('aria-current="true"');
});

it("never initializes WebKit media when Linux opens a recording", () => {
  const html = render(true, [], true);
  expect(html).not.toContain("<audio");
  expect(html).not.toContain("recording://");
  expect(html).toContain("↓ 下载");
  expect(html).not.toMatch(/aria-label="播放录音"[^>]*disabled/);
});

it("shows final analysis progress and retry even with provisional notes", () => {
  expect(render(false, [], false, { running: true })).toContain(
    "正在整理会议记录",
  );
  const failed = render(false, [], false, {
    running: false,
    error: "连接中断",
  });
  expect(failed).toContain("连接中断");
  expect(failed).toContain("用 OpenAI 重新生成纪要与时间线");
  expect(failed).toContain("已有会中摘要");
});

it("reopens both unsaved drafts in their editors", () => {
  const html = render(false, [], false, undefined, {
    notes: "未保存纪要",
    transcriptText: "未保存原文",
  });
  expect(html).toContain("未保存纪要</textarea>");
  expect(html).toContain("未保存原文</textarea>");
  expect(html).toContain("保存校对");
});

it("distinguishes section progress from the final merge", () => {
  const progress = (done: number) =>
    render(false, [], false, { running: true, done, total: 3 });
  expect(progress(1)).toContain("已完成 1 / 3");
  expect(progress(3)).toContain("正在合并各段要点");
});
