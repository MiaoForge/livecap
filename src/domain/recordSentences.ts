/// <reference lib="es2022.intl" />

const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });

export function timedSentences(text: string, startMs?: number, endMs?: number) {
  const parts = Array.from(sentences.segment(text), (part) => part.segment);
  if (parts.length === 0) return [];
  const total = parts.reduce((length, part) => length + part.trim().length, 0);
  const duration = startMs != null && endMs != null ? endMs - startMs : 0;
  let offset = 0;
  return parts.map((part) => {
    const from = offset;
    offset += part.trim().length;
    return {
      text: part,
      startMs:
        startMs != null && duration > 0 && total > 0
          ? startMs + (duration * from) / total
          : undefined,
      endMs:
        startMs != null && duration > 0 && total > 0
          ? startMs + (duration * offset) / total
          : undefined,
    };
  });
}

// Overlapping speakers can arrive out of order. Preserve the last matching
// transcript row, even after seeking backwards or past a nested interval.
export function createPlaybackIndex(
  segments: readonly { startMs?: number; endMs?: number }[],
) {
  const spans: {
    start: number;
    end: number;
    index: number;
    maxEnd: number;
  }[] = [];
  segments.forEach(({ startMs, endMs }, index) => {
    if (startMs != null && endMs != null && startMs < endMs) {
      spans.push({ start: startMs, end: endMs, index, maxEnd: endMs });
    }
  });
  spans.sort((a, b) => a.start - b.start);
  for (let i = 1; i < spans.length; i++) {
    spans[i].maxEnd = Math.max(spans[i - 1].maxEnd, spans[i].end);
  }

  return (position: number) => {
    let low = 0;
    let high = spans.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (spans[mid].start <= position) low = mid + 1;
      else high = mid;
    }
    let active = -1;
    for (let i = low - 1; i >= 0 && spans[i].maxEnd > position; i--) {
      if (spans[i].end > position) active = Math.max(active, spans[i].index);
    }
    return active;
  };
}
