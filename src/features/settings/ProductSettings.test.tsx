import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ProductSettings } from "./ProductSettings";
import { defaults } from "../../api/client";

it.each([
  { microphone: true, active: false },
  { microphone: false, active: false },
  { microphone: true, active: true },
])(
  "shows the saved meeting microphone setting (%j)",
  ({ microphone, active }) => {
    const html = renderToStaticMarkup(
      <ProductSettings
        settings={{ ...defaults, meetingMicrophone: microphone }}
        setSettings={() => {}}
        keys={{}}
        onKeys={() => {}}
        active={active}
        preview={() => {}}
        fail={() => {}}
      />,
    );
    const toggle = html.match(/<button[^>]*aria-label="会议麦克风"[^>]*>/)?.[0];
    expect(toggle).toContain(`aria-checked="${microphone}"`);
    expect(toggle?.includes('disabled=""')).toBe(active);
  },
);

it.each([false, true])(
  "shows a caption pinning control only when Livecap manages placement (%s)",
  (compositorManagesCaptions) => {
    const html = renderToStaticMarkup(
      <ProductSettings
        initialTab="appearance"
        settings={defaults}
        setSettings={() => {}}
        keys={{}}
        onKeys={() => {}}
        active={false}
        compositorManagesCaptions={compositorManagesCaptions}
        preview={() => {}}
        fail={() => {}}
      />,
    );
    expect(html.includes('aria-label="字幕窗始终置顶"')).toBe(
      !compositorManagesCaptions,
    );
    expect(html.includes("由系统管理")).toBe(compositorManagesCaptions);
  },
);
