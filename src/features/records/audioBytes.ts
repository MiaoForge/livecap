const CHUNK_SIZE = 1024 * 1024;

export type ReadChunk = (
  offset: number,
  length: number,
) => Promise<ArrayBuffer | number[]>;

// Livecap finalizes the RIFF size before publishing a recording. The size
// excludes the first 8 bytes and lets us detect short reads, even at EOF.
export function recordingSize(buffer: ArrayBuffer) {
  const header = new DataView(buffer);
  if (
    buffer.byteLength < 44 ||
    header.getUint32(0) !== 0x52494646 || // RIFF
    header.getUint32(8) !== 0x57415645 // WAVE
  )
    throw Error("录音文件格式无效。");
  return header.getUint32(4, true) + 8;
}

export async function loadRecording(
  read: ReadChunk,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  const chunks: Blob[] = [];
  let offset = 0;
  let total: number | undefined;
  let lastPercent = 0;
  while (total === undefined || offset < total) {
    if (signal.aborted) return;
    const length =
      total === undefined ? CHUNK_SIZE : Math.min(CHUNK_SIZE, total - offset);
    const result = await read(offset, length);
    if (signal.aborted) return;
    const buffer = audioBuffer(result);
    total ??= recordingSize(buffer);
    if (buffer.byteLength !== Math.min(length, total - offset))
      throw Error("录音读取不完整。");
    chunks.push(new Blob([buffer]));
    offset += buffer.byteLength;
    const percent = Math.floor((offset * 100) / total);
    if (percent >= lastPercent + 5 || percent === 100) {
      lastPercent = percent;
      progress(percent);
    }
  }
  return new Blob(chunks, { type: "audio/wav" });
}

// Tauri's message bridge can deliver raw bytes as a numeric array.
export function audioBuffer(result: ArrayBuffer | number[]) {
  return Array.isArray(result) ? new Uint8Array(result).buffer : result;
}
