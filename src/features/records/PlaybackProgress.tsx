import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { time } from "../../lib/format";

type Props = {
  position: number;
  duration: number;
  disabled: boolean;
  seek: (ms: number) => void;
  playButton: ReactNode;
  children: ReactNode;
};

function clock(ms: number, duration: number) {
  if (duration < 3600000) return time(ms);
  return Math.floor(ms / 3600000) + ":" + time(ms % 3600000);
}

export function PlaybackProgress({
  position,
  duration,
  disabled,
  seek,
  playButton,
  children,
}: Props) {
  // Keep the draft local so pointer moves don't restart PCM reads or
  // rerender the transcript. A playback tick may arrive during the drag.
  const drag = useRef<{
    id: number;
    target?: number;
    canceled?: boolean;
  } | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const value = Math.min(duration, preview ?? position);
  const label = clock(value, duration) + " / " + clock(duration, duration);

  function finish(commit: boolean) {
    const target = drag.current?.target;
    drag.current = null;
    setPreview(null);
    if (commit && target != null && !disabled) seek(target);
  }

  return (
    <>
      <input
        id="audio-seek"
        aria-label="播放进度"
        aria-valuetext={label}
        title="方向键跳转 5 秒，Shift + 方向键跳转 30 秒"
        type="range"
        min="0"
        max={Math.max(duration, 1)}
        value={value}
        style={
          {
            "--played": (100 * value) / Math.max(duration, 1) + "%",
          } as CSSProperties
        }
        disabled={disabled}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary || drag.current) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId };
          setPreview(position);
        }}
        onChange={(event) => {
          const target = event.currentTarget.valueAsNumber;
          if (drag.current?.canceled) return;
          if (drag.current) {
            drag.current.target = target;
            setPreview(target);
          } else seek(target);
        }}
        onPointerUp={(event) => {
          if (drag.current?.id === event.pointerId) finish(true);
        }}
        onPointerCancel={(event) => {
          if (drag.current?.id === event.pointerId) finish(false);
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.id === event.pointerId) finish(false);
        }}
        onBlur={() => finish(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && drag.current) {
            drag.current = { id: drag.current.id, canceled: true };
            setPreview(null);
            return;
          }
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          const forward = event.key === "ArrowRight" || event.key === "ArrowUp";
          if (
            !forward &&
            event.key !== "ArrowLeft" &&
            event.key !== "ArrowDown"
          )
            return;
          event.preventDefault();
          if (drag.current) return;
          const step = event.shiftKey ? 30000 : 5000;
          seek(
            Math.min(duration, Math.max(0, value + (forward ? step : -step))),
          );
        }}
      />
      <div className="audio-controls">
        {playButton}
        <span id="audio-clock">{label}</span>
        {children}
      </div>
    </>
  );
}
