import { useEffect, useRef, useState } from "react";
import { recordingReader } from "./recordingReader";
import { downloadBlob } from "../../lib/format";
import { loadRecording } from "./audioBytes";

// A media URL can return a partial response. Only download a complete WAV.
export function RecordingDownload({
  id,
  title,
  fail,
}: {
  id: number;
  title: string;
  fail: (error: unknown) => void;
}) {
  const request = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function download() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setProgress(0);
    try {
      const blob = await loadRecording(
        recordingReader(id),
        controller.signal,
        setProgress,
      );
      if (blob && !controller.signal.aborted)
        downloadBlob(blob, title + ".wav");
    } catch (error) {
      if (!controller.signal.aborted) fail(error);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setProgress(null);
    }
  }

  return (
    <button className="ghost" disabled={progress !== null} onClick={download}>
      {progress === null ? "↓ 下载" : `准备中 ${progress}%`}
    </button>
  );
}
