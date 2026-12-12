import { audioBuffer, recordingSize, type ReadChunk } from "./audioBytes";

const HEADER = 44;

// The native WavWriter produces a fixed mono PCM16 little-endian layout.
// Decode only the requested samples when a WebView lacks a WAV decoder.
function pcmFormat(bytes: ArrayBuffer) {
  const size = recordingSize(bytes);
  const view = new DataView(bytes);
  const rate = view.getUint32(24, true);
  const length = view.getUint32(40, true);
  if (
    view.getUint32(12) !== 0x666d7420 || // fmt
    view.getUint16(20, true) !== 1 ||
    view.getUint16(22, true) !== 1 ||
    view.getUint16(34, true) !== 16 ||
    view.getUint32(36) !== 0x64617461 || // data
    !length ||
    length % 2 ||
    length + HEADER !== size ||
    rate < 8000 ||
    rate > 96000
  )
    throw Error("不支持此录音格式。");
  return { rate, frames: length / 2 };
}

export async function playPcm(
  context: AudioContext,
  read: ReadChunk,
  signal: AbortSignal,
  startMs: number,
  speed: number,
  update: (ms: number, buffering: boolean) => void,
) {
  const queue: { source: AudioBufferSourceNode; ended: Promise<void> }[] = [];
  let position = startMs;
  let anchor = 0;
  let until = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  function stop() {
    clearInterval(timer);
    for (const { source } of queue.splice(0)) source.stop();
  }
  signal.addEventListener("abort", stop, { once: true });
  try {
    if (signal.aborted) return;
    await context.resume();
    if (signal.aborted) return;
    const header = audioBuffer(await read(0, HEADER));
    if (signal.aborted) return;
    const { rate, frames } = pcmFormat(header);
    let frame = Math.min(frames, Math.floor((startMs * rate) / 1000));
    while (frame < frames) {
      // Schedule the next two seconds on the audio clock before the current
      // buffer finishes. Reading ahead stops at two live buffers.
      if (queue.length === 2) {
        await queue[0].ended;
        queue.shift();
        if (signal.aborted) return;
      }
      const count = Math.min(rate * 2, frames - frame);
      const bytes = audioBuffer(await read(HEADER + frame * 2, count * 2));
      if (signal.aborted) return;
      if (bytes.byteLength !== count * 2) throw Error("录音读取不完整。");
      const samples = new DataView(bytes);
      const buffer = context.createBuffer(1, count, rate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < count; i++)
        channel[i] = samples.getInt16(i * 2, true) / 32768;

      const source = context.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = speed;
      source.connect(context.destination);
      const ended = new Promise<void>((resolve) => {
        source.onended = () => resolve();
      });
      const start = Math.max(context.currentTime, until);
      if (start > until || !timer) {
        anchor = start;
        position = (frame * 1000) / rate;
      }
      until = start + count / rate / speed;
      source.start(start);
      queue.push({ source, ended });
      if (!timer) {
        update(position, false);
        timer = setInterval(() => {
          const now = context.currentTime;
          const elapsed = Math.min(now, until) - anchor;
          update(position + elapsed * speed * 1000, now >= until);
        }, 200);
      }
      frame += count;
    }
    if (queue.length) await queue[queue.length - 1].ended;
    if (!signal.aborted) update((frames * 1000) / rate, false);
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}
