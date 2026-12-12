import { expect, it, vi } from "vitest";
import { pcmRecording, playPcm } from "./pcmPlayback";

const rate = 24000;
const second = rate * 2;
function header(seconds: number) {
  const data = new ArrayBuffer(44);
  const view = new DataView(data);
  view.setUint32(0, 0x52494646);
  view.setUint32(4, seconds * second + 36, true);
  view.setUint32(8, 0x57415645);
  view.setUint32(12, 0x666d7420);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461);
  view.setUint32(40, seconds * second, true);
  return data;
}

function clock() {
  const sources: ReturnType<typeof makeSource>[] = [];
  function makeSource() {
    return {
      playbackRate: { value: 1 },
      connect: vi.fn(),
      start: vi.fn(),
      onended: () => {},
      stop: vi.fn(function (this: { onended: () => void }) {
        this.onended();
      }),
    };
  }
  const samples: Float32Array[] = [];
  const context = {
    currentTime: 5,
    resume: async () => {},
    createBuffer: (_: number, count: number) => {
      const channel = new Float32Array(count);
      samples.push(channel);
      return { getChannelData: () => channel };
    },
    createBufferSource: () => {
      const source = makeSource();
      sources.push(source);
      return source;
    },
  };
  return {
    context: context as unknown as AudioContext,
    sources,
    samples,
    advance: (seconds: number) => {
      context.currentTime += seconds;
    },
  };
}

it("starts near the end of an hour before the next read resolves", async () => {
  const { context, sources, samples } = clock();
  const controller = new AbortController();
  let release!: (buffer: ArrayBuffer) => void;
  const pending = new Promise<ArrayBuffer>((resolve) => {
    release = resolve;
  });
  const start = 3590;
  const offset = 44 + second * start;
  const read = vi.fn(async (from: number, length: number) => {
    if (!from) return header(3600);
    if (from !== offset) return pending;
    const data = new ArrayBuffer(length);
    new DataView(data).setInt16(0, -32768, true);
    return data;
  });
  const result = playPcm(
    context,
    pcmRecording(read),
    controller.signal,
    start * 1000,
    2,
    vi.fn(),
  );
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  expect(read.mock.calls).toEqual([
    [0, 44],
    [offset, second * 2],
    [offset + second * 2, second * 2],
  ]);
  expect(samples[0][0]).toBe(-1);
  expect(sources[0].start).toHaveBeenCalledWith(5);
  expect(sources[0].playbackRate.value).toBe(1);
  expect(samples[0]).toHaveLength(rate);
  controller.abort();
  expect(sources[0].stop).toHaveBeenCalled();
  release(new ArrayBuffer(second * 2));
  await result;
  expect(sources).toHaveLength(1);
});

it("bounds read-ahead and schedules the final partial buffer", async () => {
  const { context, sources, samples } = clock();
  const read = vi.fn(async (offset: number, length: number) =>
    offset ? new ArrayBuffer(length) : header(5),
  );
  const update = vi.fn();
  const result = playPcm(
    context,
    pcmRecording(read),
    new AbortController().signal,
    0,
    2,
    update,
  );
  await vi.waitFor(() => expect(sources).toHaveLength(2));
  expect(read).toHaveBeenCalledTimes(3);
  expect(sources[1].start).toHaveBeenCalledWith(6);
  sources[0].onended();
  await vi.waitFor(() => expect(sources).toHaveLength(3));
  expect(sources[2].start).toHaveBeenCalledWith(7);
  expect(samples[2].length).toBe(rate / 2);
  sources[1].onended();
  sources[2].onended();
  await result;
  expect(update).toHaveBeenLastCalledWith(5000, false);
});

it("stops both queued buffers immediately on seek or pause", async () => {
  const { context, sources } = clock();
  const controller = new AbortController();
  const result = playPcm(
    context,
    pcmRecording(async (offset, length) =>
      offset ? new ArrayBuffer(length) : header(60),
    ),
    controller.signal,
    0,
    1,
    vi.fn(),
  );
  await vi.waitFor(() => expect(sources).toHaveLength(2));
  controller.abort();
  await result;
  for (const source of sources) expect(source.stop).toHaveBeenCalledTimes(1);
});

it("rejects unsupported or truncated PCM", async () => {
  const { context, sources } = clock();
  const start = (data: ArrayBuffer) =>
    playPcm(
      context,
      pcmRecording(async (offset) => (offset ? new ArrayBuffer(0) : data)),
      new AbortController().signal,
      0,
      1,
      vi.fn(),
    );
  const stereo = header(1);
  new DataView(stereo).setUint16(22, 2, true);
  await expect(start(stereo)).rejects.toThrow("格式");
  await expect(start(header(1))).rejects.toThrow("不完整");
  expect(sources).toEqual([]);
});

it("captures the source time between ticks at 2x", async () => {
  const { context, sources, advance } = clock();
  const controller = new AbortController();
  const update = vi.fn();
  const result = playPcm(
    context,
    pcmRecording(async (offset, length) =>
      offset ? new ArrayBuffer(length) : header(60),
    ),
    controller.signal,
    10000,
    2,
    update,
  );
  await vi.waitFor(() => expect(sources).toHaveLength(2));
  advance(0.125);
  controller.abort();
  expect(update).toHaveBeenLastCalledWith(10250, false);
  await result;
});

it("shares one header read across seeks and retries bad headers", async () => {
  const read = vi
    .fn()
    .mockRejectedValueOnce(Error("read failed"))
    .mockResolvedValueOnce(new ArrayBuffer(0))
    .mockResolvedValue(header(60));
  const recording = pcmRecording(read);
  await expect(recording.format()).rejects.toThrow("read failed");
  await expect(recording.format()).rejects.toThrow("格式");
  const { context, sources } = clock();
  const update = vi.fn();
  const seekEnd = () =>
    playPcm(context, recording, new AbortController().signal, 60000, 1, update);
  await Promise.all([seekEnd(), seekEnd()]);
  await seekEnd();
  expect(read).toHaveBeenCalledTimes(3);
  expect(update).toHaveBeenCalledTimes(3);
  expect(update).toHaveBeenLastCalledWith(60000, false);
  expect(sources).toHaveLength(0);
  await pcmRecording(read).format();
  expect(read).toHaveBeenCalledTimes(4);
});
