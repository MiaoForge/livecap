import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { playLinux } from "./linuxPlayback";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

function fixture() {
  const rate = 24000;
  const read = vi.fn(async (_offset: number, length: number) => {
    const buffer = new ArrayBuffer(length);
    new DataView(buffer).setInt16(0, -16384, true);
    return buffer;
  });
  const recording = {
    read,
    format: async () => ({ rate, frames: rate * 3600 }),
  };
  const controller = new AbortController();
  const update = vi.fn();
  const ipc = vi.mocked(invoke);
  ipc.mockReset().mockResolvedValueOnce(17).mockResolvedValue(50);
  return { controller, recording, ipc, update };
}

it("streams from a seek and drains the exact 2x tail", async () => {
  const { controller, recording, ipc, update } = fixture();
  const start = 3599500;
  await playLinux(recording, controller.signal, start, 2, update);
  expect(recording.read.mock.calls).toEqual([[44 + start * 48, 24000]]);
  expect(ipc).toHaveBeenCalledWith("open_playback", { rate: 24000 });
  const writes = ipc.mock.calls.filter(([name]) => name === "write_playback");
  expect(writes.map(([, bytes]) => (bytes as Uint8Array).byteLength)).toEqual([
    9600, 9600, 4800,
  ]);
  expect(writes[0][2]?.headers).toEqual({ "x-playback-id": "17" });
  const bytes = writes[0][1] as Uint8Array;
  expect(new Float32Array(bytes.buffer, bytes.byteOffset, 1)[0]).toBe(-0.5);
  expect(update).toHaveBeenNthCalledWith(1, start + 100, false);
  expect(update).toHaveBeenLastCalledWith(3600000, false);
  expect(ipc).toHaveBeenLastCalledWith("close_playback", {
    id: 17,
    drain: true,
  });
});

it("flushes on pause without stale writes or updates", async () => {
  const { controller, recording, ipc, update } = fixture();
  ipc.mockImplementationOnce(async () => {
    controller.abort();
    return 100;
  });
  await playLinux(recording, controller.signal, 0, 1, update);
  expect(recording.read).toHaveBeenCalledTimes(1);
  expect(update).not.toHaveBeenCalled();
  expect(ipc).toHaveBeenCalledTimes(3);
  expect(ipc).toHaveBeenLastCalledWith("close_playback", {
    id: 17,
    drain: false,
  });
});

it("releases the output on a truncated read", async () => {
  const { controller, recording, ipc, update } = fixture();
  recording.read.mockResolvedValueOnce(new ArrayBuffer(0));
  await expect(
    playLinux(recording, controller.signal, 0, 1, update),
  ).rejects.toThrow("录音读取不完整");
  expect(ipc).toHaveBeenLastCalledWith("close_playback", {
    id: 17,
    drain: false,
  });
});
