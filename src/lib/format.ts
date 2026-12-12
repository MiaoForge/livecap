import type { CSSProperties } from "react";
import type { Settings } from "../api/client";

export const money = (v: number | null | undefined): string =>
  v == null ? "—" : "$" + v.toFixed(v > 0 && v < 0.01 ? 4 : 2);

export const time = (ms: number): string =>
  `${Math.floor(ms / 60000)
    .toString()
    .padStart(2, "0")}:${Math.floor((ms / 1000) % 60)
    .toString()
    .padStart(2, "0")}`;

export function durationClock(ms: number, duration = ms) {
  if (duration < 3600000) return time(ms);
  return Math.floor(ms / 3600000) + ":" + time(ms % 3600000);
}

export const date = (s: string): string =>
  new Date(s).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

export const formatError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const ACTIVE_STATUSES = new Set([
  "connecting",
  "listening",
  "paused",
  "stopping",
]);

export const isActiveSessionStatus = (status: string): boolean =>
  ACTIVE_STATUSES.has(status);

export const SESSION_STATUS_LABELS: Record<string, string> = {
  idle: "待命",
  connecting: "连接中",
  listening: "收音中",
  paused: "已暂停",
  stopping: "停止中",
  error: "连接异常",
};

export const sessionStatusLabel = (status: string): string =>
  SESSION_STATUS_LABELS[status] ?? status;

export function captionSurfaceStyle(
  settings: Pick<Settings, "captionTheme" | "captionOpacity" | "fontSize">,
): CSSProperties {
  const rgb =
    settings.captionTheme === "light" ? "250, 250, 249" : "22, 27, 24";
  return {
    background: `rgba(${rgb}, ${settings.captionOpacity})`,
    "--caption-size": `${settings.fontSize}px`,
  } as CSSProperties;
}
