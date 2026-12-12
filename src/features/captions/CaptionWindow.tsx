import { useEffect, useRef, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { GripHorizontal, Pause, Play, Square, X } from "lucide-react";
import { api, defaults } from "../../api/client";
import type { Settings } from "../../api/client";
import type { CaptionState } from "../../domain/captions";
import { selectOverlayText } from "../../domain/captionPresentation";
import { formatError, isActiveSessionStatus } from "../../lib/format";
import { useNotify } from "../../components/Notifications";
import { languageName } from "../settings/ProductSettings";

export type SessionStatus = { state: string; message?: string };

export type CaptionSnapshot = ReturnType<typeof captionSnapshot>;

export function captionSnapshot(
  captions: CaptionState,
  status: SessionStatus,
  settings: Settings,
  mode: "subtitle" | "meeting",
) {
  const {
    fontSize,
    alwaysOnTop,
    targetLanguage,
    captionMode,
    translationFirst,
    captionTheme,
    captionOpacity,
  } = settings;
  return {
    sessionId: captions.sessionId,
    text: selectOverlayText(captions, targetLanguage, captionMode),
    status,
    settings: {
      fontSize,
      alwaysOnTop,
      targetLanguage,
      captionMode,
      translationFirst,
      captionTheme,
      captionOpacity,
    },
    mode,
  };
}

let captionWindowUsesCompositor: Promise<boolean> | undefined;

export function getCaptionWindowPlacement() {
  return (captionWindowUsesCompositor ??= api<boolean>(
    "caption_window_uses_compositor",
  ));
}

const WINDOW_STATUS_LABELS: Record<string, string> = {
  listening: "实时字幕",
  paused: "会议已暂停",
  connecting: "正在连接",
  stopping: "正在保存",
  idle: "字幕预览",
  error: "连接中断",
};

function Captions({ snapshot }: { snapshot: CaptionSnapshot }) {
  const container = useRef<HTMLDivElement>(null);
  const s = snapshot.settings;
  const { original, translation, pending } = snapshot.text;
  useEffect(() => {
    container.current
      ?.querySelectorAll(".native-translation,.native-original")
      .forEach((el) => {
        el.scrollTop = el.scrollHeight;
      });
  }, [original, translation, pending, s.fontSize, s.captionMode]);
  return (
    <div
      ref={container}
      className={
        "native-captions " + (!s.translationFirst ? "original-first" : "")
      }
      style={{ fontSize: s.fontSize }}
    >
      {s.captionMode !== "original" && (
        <div
          className="native-translation"
          role="region"
          aria-label="字幕译文"
          tabIndex={0}
        >
          {translation || "等待发言…"}
        </div>
      )}
      {s.captionMode !== "translation" && (
        <div
          className="native-original"
          role="region"
          aria-label="字幕原文"
          tabIndex={0}
        >
          {original || `自动识别 → ${languageName(s.targetLanguage)}`}
        </div>
      )}
      {s.captionMode !== "translation" && pending && (
        <small role="region" aria-label="待译原文" tabIndex={0}>
          {pending}
        </small>
      )}
    </div>
  );
}

export function CaptionWindow() {
  const notify = useNotify();
  useEffect(() => {
    document.body.classList.add("caption-surface");
    return () => document.body.classList.remove("caption-surface");
  }, []);
  const [snapshot, setSnapshot] = useState<CaptionSnapshot>({
    sessionId: "",
    text: { original: undefined, translation: undefined, pending: undefined },
    status: { state: "idle" },
    settings: defaults,
    mode: "subtitle",
  });
  useEffect(() => {
    const subscription = listen<CaptionSnapshot>(
      "livecap-caption-state",
      (event) => {
        setSnapshot(event.payload);
      },
    );
    void subscription.then(() => emit("livecap-caption-ready"));
    return () => {
      void subscription.then((unlisten) => unlisten());
    };
  }, []);
  const { settings, status } = snapshot;
  useEffect(() => {
    let disposed = false;
    void getCaptionWindowPlacement()
      .then((compositorManaged) => {
        if (!disposed && !compositorManaged)
          return getCurrentWindow().setAlwaysOnTop(settings.alwaysOnTop);
      })
      .catch(() => {
        if (!disposed) notify("无法应用字幕窗置顶设置。");
      });
    return () => {
      disposed = true;
    };
  }, [notify, settings.alwaysOnTop]);
  const running = isActiveSessionStatus(status.state);
  const label = WINDOW_STATUS_LABELS[status.state];
  return (
    <main
      aria-label="独立字幕窗口"
      className={"native-caption-window " + settings.captionTheme}
      style={{
        backgroundColor:
          settings.captionTheme === "dark"
            ? `rgba(22,27,24,${settings.captionOpacity})`
            : `rgba(250,252,247,${settings.captionOpacity})`,
      }}
    >
      <h1 className="sr-only">实时字幕</h1>
      <header
        onMouseDown={(event) => {
          if (
            event.button === 0 &&
            !(event.target as HTMLElement).closest("button")
          )
            void getCurrentWindow()
              .startDragging()
              .catch(() => notify("无法拖动字幕窗口。"));
        }}
      >
        <span className="caption-window-state">
          <i className={running ? "live" : ""} />
          {label}
        </span>
        <GripHorizontal className="caption-grip" size={18} aria-hidden="true" />
        <div className="caption-window-controls">
          {snapshot.mode === "meeting" &&
            ["listening", "paused"].includes(status.state) && (
              <button
                title={status.state === "paused" ? "继续会议" : "暂停会议"}
                aria-label={status.state === "paused" ? "继续会议" : "暂停会议"}
                onClick={() =>
                  void api("set_meeting_paused", {
                    paused: status.state !== "paused",
                  }).catch((reason) => notify(formatError(reason)))
                }
              >
                {status.state === "paused" ? (
                  <Play size={13} />
                ) : (
                  <Pause size={13} />
                )}
              </button>
            )}
          {running && (
            <button
              title="结束会话"
              aria-label="结束会话"
              disabled={status.state === "stopping"}
              onClick={() => void emit("livecap-stop-request")}
            >
              <Square size={13} />
            </button>
          )}
          <button
            title="隐藏字幕窗"
            aria-label="隐藏字幕窗"
            onClick={() => void getCurrentWindow().hide()}
          >
            <X size={16} />
          </button>
        </div>
      </header>
      <Captions snapshot={snapshot} />
    </main>
  );
}
