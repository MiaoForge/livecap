import { invoke } from "@tauri-apps/api/core";
import { readSamples, type pcmRecording } from "./pcmPlayback";
import { createTimeStretch } from "./timeStretch";

export async function playLinux(
  recording: ReturnType<typeof pcmRecording>,
  signal: AbortSignal,
  startMs: number,
  speed: number,
  update: (ms: number, buffering: boolean) => void,
) {
  const { rate, frames } = await recording.format();
  if (signal.aborted) return;
  const duration = (frames * 1000) / rate;
  let frame = Math.floor((startMs * rate) / 1000);
  if (frame >= frames) return update(duration, false);

  const stretch = createTimeStretch(rate, speed);
  const id = await invoke<number>("open_playback", { rate });
  let drain = false;
  let written = 0;
  let position = startMs;
  try {
    while (frame < frames && !signal.aborted) {
      const count = Math.min(rate, frames - frame);
      const input = await readSamples(recording, frame, count);
      if (signal.aborted) return;
      frame += count;
      const output = stretch(input, frame === frames);
      // PulseAudio applies backpressure. Keep at most one 100 ms write
      // outstanding and subtract device latency from the subtitle clock.
      const block = Math.floor(rate / 10);
      for (let i = 0; i < output.length; i += block) {
        const samples = output.subarray(i, i + block);
        const bytes = new Uint8Array(
          samples.buffer,
          samples.byteOffset,
          samples.byteLength,
        );
        const latency = await invoke<number>("write_playback", bytes, {
          headers: { "x-playback-id": String(id) },
        });
        if (signal.aborted) return;
        written += samples.length;
        const played = (written * 1000) / rate - latency;
        position = Math.max(position, startMs + played * speed);
        update(Math.min(position, duration), false);
      }
    }
    drain = !signal.aborted;
  } finally {
    await invoke("close_playback", { id, drain });
  }
  if (!signal.aborted) update(duration, false);
}
