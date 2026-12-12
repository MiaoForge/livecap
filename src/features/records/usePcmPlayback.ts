import { useCallback, useEffect, useRef } from "react";
import { playPcm } from "./pcmPlayback";
import { recordingReader } from "./recordingReader";

export function usePcmPlayback(
  id: number,
  setPosition: (ms: number) => void,
  setPlaying: (playing: boolean) => void,
  setBuffering: (waiting: boolean) => void,
  onError: (error: unknown) => void,
) {
  const context = useRef<AudioContext | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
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
    async (ms: number, rate: number) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setPlaying(true);
      setBuffering(true);
      try {
        context.current ??= new AudioContext();
        await playPcm(
          context.current,
          recordingReader(id),
          controller.signal,
          ms,
          rate,
          (position, buffering) => {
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
    [id, onError, pause, setBuffering, setPlaying, setPosition],
  );

  return { start, pause };
}
