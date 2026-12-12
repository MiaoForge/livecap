import { expect, it, vi } from "vitest";
import { loadRecording } from "./audioBytes";

function wav(length: number) {
  const bytes = new Uint8Array(length);
  const header = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("RIFF"));
  bytes.set(new TextEncoder().encode("WAVE"), 8);
  header.setUint32(4, length - 8, true);
  bytes.set([0, 1, 254, 255], length - 4);
  return bytes;
}

it("assembles both WAV bridge formats and reports progress", async () => {
  const size = 1024 * 1024;
  const bytes = wav(size + 4);
  const progress = vi.fn();
  const read = vi.fn(async (offset: number, length: number) => {
    const part = bytes.slice(offset, offset + length);
    return offset ? Array.from(part) : part.buffer;
  });
  const audio = await loadRecording(
    read,
    new AbortController().signal,
    progress,
  );
  expect(read.mock.calls).toEqual([
    [0, size],
    [size, 4],
  ]);
  expect(audio?.size).toBe(bytes.length);
  expect(audio?.type).toBe("audio/wav");
  expect(await audio?.slice(-4).arrayBuffer()).toEqual(bytes.slice(-4).buffer);
  expect(progress.mock.calls).toEqual([[99], [100]]);
});

it("stops reading after closing the record", async () => {
  const controller = new AbortController();
  const progress = vi.fn();
  const read = vi.fn(async () => {
    controller.abort();
    return wav(44).buffer;
  });
  expect(
    await loadRecording(read, controller.signal, progress),
  ).toBeUndefined();
  expect(progress).not.toHaveBeenCalled();
});

it("rejects malformed headers, truncated chunks and failed reads", async () => {
  const load = (read: () => Promise<ArrayBuffer>) =>
    loadRecording(read, new AbortController().signal, vi.fn());
  await expect(load(async () => new ArrayBuffer(44))).rejects.toThrow("格式");
  await expect(load(async () => wav(50).buffer.slice(0, 48))).rejects.toThrow(
    "不完整",
  );
  await expect(
    load(async () => {
      throw Error("offline");
    }),
  ).rejects.toThrow("offline");
});

it("finishes an exact chunk without an extra EOF request", async () => {
  const read = vi.fn(async () => wav(1024 * 1024).buffer);
  const audio = await loadRecording(
    read,
    new AbortController().signal,
    vi.fn(),
  );
  expect(read).toHaveBeenCalledTimes(1);
  expect(audio?.size).toBe(1024 * 1024);
});
