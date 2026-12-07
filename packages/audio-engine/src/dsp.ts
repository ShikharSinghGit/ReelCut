/** Small numeric helpers shared by the audio analysers. All are pure and allocation-light. */

export function mean(values: ArrayLike<number>, start = 0, end = values.length): number {
  const n = end - start;
  if (n <= 0) return 0;
  let sum = 0;
  for (let i = start; i < end; i++) sum += values[i]!;
  return sum / n;
}

export function std(values: ArrayLike<number>): number {
  const m = mean(values);
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += (values[i]! - m) ** 2;
  return values.length ? Math.sqrt(sum / values.length) : 0;
}

/** Percentile (0 to 100) by sorting a copy, with linear interpolation. */
export function percentile(values: ArrayLike<number>, p: number): number {
  if (values.length === 0) return 0;
  const sorted = Float64Array.from(values).sort();
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (rank - lo);
}

export function median(values: ArrayLike<number>): number {
  return percentile(values, 50);
}

/** Centred moving average over `radius` samples on each side. O(n) with a running sum. */
export function movingAverage(values: ArrayLike<number>, radius: number): Float32Array {
  const n = values.length;
  const out = new Float32Array(n);
  if (n === 0) return out;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i]! + values[i]!;
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - radius);
    const hi = Math.min(n, i + radius + 1);
    out[i] = (prefix[hi]! - prefix[lo]!) / (hi - lo);
  }
  return out;
}

/** Divides by the given percentile and clamps to 0 to 1, so a few spikes do not flatten the curve. */
export function normalizeByPercentile(values: ArrayLike<number>, p = 99): Float32Array {
  const ref = percentile(values, p);
  const out = new Float32Array(values.length);
  if (ref <= 0) return out;
  for (let i = 0; i < values.length; i++) out[i] = Math.min(1, Math.max(0, values[i]! / ref));
  return out;
}

/**
 * Indices of local maxima above `threshold(i)`, at least `minDistance` apart.
 * When peaks conflict, the higher one wins.
 */
export function pickPeaks(
  values: ArrayLike<number>,
  minDistance: number,
  threshold: (i: number) => number,
  neighborhood = 1,
): number[] {
  const candidates: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v <= threshold(i)) continue;
    let isMax = true;
    for (let j = Math.max(0, i - neighborhood); j <= Math.min(values.length - 1, i + neighborhood); j++) {
      if (values[j]! > v || (values[j] === v && j < i)) {
        isMax = false;
        break;
      }
    }
    if (isMax) candidates.push(i);
  }
  candidates.sort((a, b) => values[b]! - values[a]!);
  const kept: number[] = [];
  for (const c of candidates) {
    if (kept.every((k) => Math.abs(k - c) >= minDistance)) kept.push(c);
  }
  return kept.sort((a, b) => a - b);
}

/** Least-squares slope of values against their index. */
export function slope(values: ArrayLike<number>, start = 0, end = values.length): number {
  const n = end - start;
  if (n < 2) return 0;
  const mx = (n - 1) / 2;
  const my = mean(values, start, end);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - mx) * (values[start + i]! - my);
    den += (i - mx) ** 2;
  }
  return num / den;
}

export const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
