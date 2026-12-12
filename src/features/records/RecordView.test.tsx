import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { RecordView } from "./RecordView";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string, scheme: string) =>
    scheme + "://localhost/" + path,
  isTauri: () => true,
  invoke: vi.fn(),
}));

function render(audioAvailable: boolean) {
  return renderToStaticMarkup(
    <RecordView
      record={{
        id: 17,
        title: "Long meeting",
        createdAt: "2026-01-01T00:00:00Z",
        durationMs: 3600000,
        provider: "openai",
        status: "complete",
        audioAvailable,
        error: null,
        usage: null,
        notes: "",
        transcriptEvents: [],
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
  expect(html).not.toMatch(/aria-label="播放录音"[^>]*disabled/);
  expect(html).not.toMatch(/aria-label="播放进度"[^>]*disabled/);
});

it("omits the stream and download for a text-only record", () => {
  const html = render(false);
  expect(html).not.toContain("<audio");
  expect(html).not.toContain("↓ 下载");
  expect(html).toContain("此记录没有音频");
});
