import { createTimeStretch } from "./timeStretch";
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

// A finalized recording is immutable. Share the pending format read across
// restarts, but let the user retry after a failed read or malformed header.
export function pcmRecording(read: ReadChunk) {
  let format: Promise<ReturnType<typeof pcmFormat>> | undefined;
  return {
    read,
    format() {
      format ??= read(0, HEADER)
        .then((bytes) => pcmFormat(audioBuffer(bytes)))
        .catch((error) => {
          format = undefined;
          throw error;
        });
      return format;
    },
  };
}

export async function readSamples(
  recording: ReturnType<typeof pcmRecording>,
  frame: number,
  count: number,
  output: Float32Array = new Float32Array(count),
) {
  const bytes = audioBuffer(
    await recording.read(HEADER + frame * 2, count * 2),
  );
  if (bytes.byteLength !== count * 2) throw Error("录音读取不完整。");
  const samples = new DataView(bytes);
  for (let i = 0; i < count; i++)
    output[i] = samples.getInt16(i * 2, true) / 32768;
  return output;
}

export async function playPcm(
  context: AudioContext,
  recording: ReturnType<typeof pcmRecording>,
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
  function currentPosition() {
    const elapsed = Math.min(context.currentTime, until) - anchor;
    return position + elapsed * speed * 1000;
  }
  function stop() {
    // Capture the clock synchronously on pause or rate change, between
    // progress ticks. A new seek can then override this position.
    if (signal.aborted && timer) update(currentPosition(), false);
    clearInterval(timer);
    timer = undefined;
    for (const { source } of queue.splice(0)) source.stop();
  }
  signal.addEventListener("abort", stop, { once: true });
  try {
    if (signal.aborted) return;
    await context.resume();
    if (signal.aborted) return;
    const { rate, frames } = await recording.format();
    if (signal.aborted) return;
    let frame = Math.min(frames, Math.floor((startMs * rate) / 1000));
    const firstFrame = frame;
    const stretch = createTimeStretch(rate, speed);
    let rendered = 0;
    while (frame < frames) {
      // Schedule the next two seconds on the audio clock before the current
      // buffer finishes. Reading ahead stops at two live buffers.
      if (queue.length === 2) {
        await queue[0].ended;
        queue.shift();
        if (signal.aborted) return;
      }
      const count = Math.min(rate * 2, frames - frame);
      const direct = speed === 1 ? context.createBuffer(1, count, rate) : null;
      const input = await readSamples(
        recording,
        frame,
        count,
        direct?.getChannelData(0),
      );
      if (signal.aborted) return;
      frame += count;
      const output = stretch(input, frame === frames);
      if (!output.length) continue;
      const buffer = direct ?? context.createBuffer(1, output.length, rate);
      if (!direct) buffer.getChannelData(0).set(output);

      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      const ended = new Promise<void>((resolve) => {
        source.onended = () => resolve();
      });
      const start = Math.max(context.currentTime, until);
      if (start > until || !timer) {
        anchor = start;
        position = ((firstFrame + rendered * speed) * 1000) / rate;
      }
      until = start + output.length / rate;
      rendered += output.length;
      source.start(start);
      queue.push({ source, ended });
      if (!timer) {
        update(position, false);
        timer = setInterval(() => {
          update(currentPosition(), context.currentTime >= until);
        }, 200);
      }
    }
    if (queue.length) await queue[queue.length - 1].ended;
    if (!signal.aborted) update((frames * 1000) / rate, false);
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}
