import { api } from "../../api/client";
import type { ReadChunk } from "./audioBytes";

export function recordingReader(id: number): ReadChunk {
  return (offset, length) =>
    api<ArrayBuffer | number[]>("read_record_audio", { id, offset, length });
}
