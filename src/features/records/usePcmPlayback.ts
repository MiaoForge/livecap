import { useCallback, useEffect, useMemo, useRef } from "react";
import { pcmRecording, playPcm } from "./pcmPlayback";
import { recordingReader } from "./recordingReader";

export function usePcmPlayback(
  id: number,
  setPosition: (ms: number) => void,
  setPlaying: (playing: boolean) => void,
  setBuffering: (waiting: boolean) => void,
  onError: (error: unknown) => void,
) {
  const recording = useMemo(() => pcmRecording(recordingReader(id)), [id]);
  const context = useRef<AudioContext | null>(null);
  const request = useRef<AbortController | null>(null);
  const cursor = useRef(0);
  useEffect(
    () => () => {
      const active = request.current;
      request.current = null;
      active?.abort();
      void context.current?.close();
      context.current = null;
    },
    [id],
  );

  const pause = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setPlaying(false);
    setBuffering(false);
  }, [setPlaying, setBuffering]);

  const start = useCallback(
    async (ms: number | null, rate: number) => {
      request.current?.abort();
      if (ms !== null) cursor.current = ms;
      setPosition(cursor.current);
      const controller = new AbortController();
      request.current = controller;
      setPlaying(true);
      setBuffering(true);
      try {
        context.current ??= new AudioContext();
        await playPcm(
          context.current,
          recording,
          controller.signal,
          cursor.current,
          rate,
          (position, buffering) => {
            if (request.current !== controller) return;
            cursor.current = position;
            setPosition(position);
            setBuffering(buffering);
          },
        );
      } catch (error) {
        if (!controller.signal.aborted) onError(error);
      } finally {
        if (!controller.signal.aborted) pause();
      }
    },
    [recording, onError, pause, setBuffering, setPlaying, setPosition],
  );

  return { start, pause, changeRate: (rate: number) => start(null, rate) };
}
