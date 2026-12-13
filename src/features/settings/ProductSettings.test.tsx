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

it.each([false, true])(
  "shows independent model choices (active=%s)",
  (active) => {
    const html = renderToStaticMarkup(
      <ProductSettings
        initialTab="models"
        settings={{
          ...defaults,
          analysisModel: "gpt-6.2-sol",
          knowledgeModel: "gpt-6.1-terra",
        }}
        setSettings={() => {}}
        keys={{}}
        onKeys={() => {}}
        active={active}
        preview={() => {}}
        fail={() => {}}
      />,
    );
    const selectors = html.match(/<select[^>]*>[\s\S]*?<\/select>/g) ?? [];
    expect(selectors).toHaveLength(3);
    ["gpt-6-luna", "gpt-6.2-sol", "gpt-6.1-terra"].forEach((id, i) => {
      expect(selectors[i]).toContain('value="' + id + '" selected=""');
      expect(selectors[i]).toContain('value="gpt-6.3-astra"');
      expect(selectors[i].includes('disabled=""')).toBe(active);
    });
  },
);
