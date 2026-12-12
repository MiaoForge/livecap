// Waveform similarity overlap-add (WSOLA). Align the next speech fragment
// with the previous fragment's tail before crossfading at the original rate.
function align(
  input: Float32Array,
  tail: Float32Array,
  expected: number,
  radius: number,
  last: number,
  stride: number,
) {
  const low = Math.max(0, Math.min(last, expected) - radius);
  const high = Math.min(last, expected + radius);
  let best = Math.min(last, expected);
  let score = -Infinity;

  function search(from: number, to: number, step: number) {
    for (let start = from; start <= to; start += step) {
      let product = 0;
      let energy = 0;
      for (let i = 0; i < tail.length; i += step) {
        const a = tail[i];
        const b = input[start + i];
        product += a * b;
        energy += a * a + b * b;
      }
      // Prefer nearby matches in quiet or periodic sections.
      const distance = (start - expected) / radius;
      const value = (2 * product) / (energy + 1e-9) - 0.01 * distance ** 2;
      if (value > score) {
        best = start;
        score = value;
      }
    }
  }
  // Coarse search at roughly 8 kHz, then refine to a single sample.
  if (stride > 1) {
    search(low, high, stride);
    score = -Infinity;
    search(Math.max(low, best - stride), Math.min(high, best + stride), 1);
  } else search(low, high, 1);
  return best;
}

export function createTimeStretch(rate: number, speed: number) {
  const hop = Math.round(rate * 0.02);
  const overlap = Math.round(rate * 0.012);
  const radius = Math.round(rate * 0.008);
  const stride = Math.max(1, Math.round(rate / 8000));
  let pending = new Float32Array(0);
  let tail = new Float32Array(0);
  let consumed = 0;
  let produced = 0;

  return (samples: Float32Array, final: boolean) => {
    if (speed === 1) return samples;
    const input = new Float32Array(pending.length + samples.length);
    input.set(pending);
    input.set(samples, pending.length);

    // Round the cumulative duration once, so drift cannot accumulate across
    // reads. Keep enough input for the next search across a chunk boundary.
    const target = Math.round((consumed + input.length) / speed);
    const output = new Float32Array(target - produced);
    let written = 0;
    while (produced < target) {
      const expected = Math.round(produced * speed) - consumed;
      if (!final && expected + radius + hop + overlap > input.length) break;
      const remaining = target - produced;
      const count = Math.min(
        hop,
        remaining,
        remaining > input.length ? Math.ceil(input.length / 2) : input.length,
      );
      // Slow playback can reach the end of the source before the last
      // fragment. Reserve its crossfade instead of splicing in a hard cut.
      const reserve = Math.min(
        overlap,
        remaining - count,
        input.length - count,
      );
      const last = input.length - count - reserve;
      const fade = Math.min(tail.length, count);
      const start = fade
        ? align(input, tail.subarray(0, fade), expected, radius, last, stride)
        : Math.min(expected, last);
      for (let i = 0; i < fade; i++) {
        const mix = (i + 1) / (fade + 1);
        output[written + i] = tail[i] * (1 - mix) + input[start + i] * mix;
      }
      output.set(input.subarray(start + fade, start + count), written + fade);
      tail = input.slice(start + count, start + count + overlap);
      written += count;
      produced += count;
    }
    const discard = Math.max(
      0,
      Math.round(produced * speed) - consumed - radius,
    );
    pending = input.slice(discard);
    consumed += discard;
    return output.subarray(0, written);
  };
}
