import type { Beat } from '@reelai/shared-types';
import { clamp01, mean, median, movingAverage, percentile, std } from './dsp';

export const MIN_BPM = 55;
export const MAX_BPM = 215;

/**
 * Onset strength from spectral flux. A local mean (about 0.4 s) is subtracted
 * and negatives clipped, so sustained loudness does not register as onsets.
 * The result is scaled to 0 to 1 by the 99th percentile.
 */
export function onsetEnvelope(flux: Float32Array, hopSec: number): Float32Array {
  const local = movingAverage(flux, Math.max(1, Math.round(0.2 / hopSec)));
  const out = new Float32Array(flux.length);
  for (let i = 0; i < flux.length; i++) out[i] = Math.max(0, flux[i]! - local[i]!);
  const ref = percentile(out, 99);
  if (ref > 0) for (let i = 0; i < out.length; i++) out[i] = Math.min(1, out[i]! / ref);
  return out;
}

export interface TempoEstimate {
  bpm: number | null;
  confidence: number;
}

/**
 * Global tempo from the autocorrelation of the onset envelope. Each lag is
 * scored with its double (which favours the true period over off-beat
 * subdivisions) and weighted by a log-normal prior centred on 120 BPM with a
 * one-octave spread. Parabolic interpolation gives a sub-frame period.
 */
export function estimateTempo(onset: Float32Array, hopSec: number): TempoEstimate {
  const n = onset.length;
  const minLag = Math.max(1, Math.floor(60 / (MAX_BPM * hopSec)));
  const maxLag = Math.ceil(60 / (MIN_BPM * hopSec));
  if (n < maxLag * 4 || std(onset) < 1e-3) return { bpm: null, confidence: 0 };

  // Onset spikes are one or two frames wide, and a beat period is rarely a whole
  // number of frames. Smoothing first stops fractional periods losing to their integer multiples.
  const smooth = movingAverage(onset, 1);
  const m = mean(smooth);
  const centered = new Float32Array(n);
  for (let i = 0; i < n; i++) centered[i] = smooth[i]! - m;
  const ac = new Float32Array(2 * maxLag + 2);
  for (let lag = 0; lag < ac.length && lag < n; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < n; i++) sum += centered[i]! * centered[i + lag]!;
    ac[lag] = sum / (n - lag);
  }
  if (ac[0]! <= 0) return { bpm: null, confidence: 0 };

  const scores = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = 60 / (lag * hopSec);
    const prior = Math.exp(-0.5 * Math.log2(bpm / 120) ** 2);
    scores[lag] = prior * (ac[lag]! + 0.5 * ac[2 * lag]!) / ac[0]!;
  }
  let best = minLag;
  for (let lag = minLag; lag <= maxLag; lag++) if (scores[lag]! > scores[best]!) best = lag;
  if (scores[best]! <= 0) return { bpm: null, confidence: 0 };

  let period = best;
  if (best > minLag && best < maxLag) {
    const a = scores[best - 1]!;
    const b = scores[best]!;
    const c = scores[best + 1]!;
    const denom = a - 2 * b + c;
    if (denom < 0) period = best + (0.5 * (a - c)) / denom;
  }
  // Confidence is periodicity: normalised autocorrelation at the chosen period.
  // Regular grooves score near 1; free-time or sparse material scores near 0.
  const periodicity = (ac[best]! + 0.5 * ac[2 * best]!) / (1.5 * ac[0]!);
  return { bpm: 60 / (period * hopSec), confidence: clamp01((periodicity - 0.1) / 0.5) };
}

/**
 * Dynamic-programming beat tracker (Ellis, 2007). Each frame's score is its
 * onset strength plus the best predecessor score, penalised by how far the gap
 * strays from the tempo period. Returns beat frame indices.
 */
export function trackBeats(onset: Float32Array, hopSec: number, bpm: number, tightness = 100): number[] {
  const n = onset.length;
  const period = 60 / (bpm * hopSec);
  const sd = std(onset);
  if (sd <= 0 || n === 0) return [];

  // Smooth the onsets with a Gaussian about period/32 wide, so beats can sit slightly off onset peaks.
  const radius = Math.max(1, Math.round(period / 2));
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-0.5 * (((i - radius) * 32) / period) ** 2));
  const local = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j >= 0 && j < n) acc += (onset[j]! / sd) * kernel[k + radius]!;
    }
    local[i] = acc;
  }

  const cum = new Float32Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2);
  const hi = Math.round(2 * period);
  for (let i = 0; i < n; i++) {
    let best = -Infinity;
    let arg = -1;
    for (let tau = i - hi; tau <= i - lo; tau++) {
      if (tau < 0) continue;
      const score = cum[tau]! - tightness * Math.log((i - tau) / period) ** 2;
      if (score > best) {
        best = score;
        arg = tau;
      }
    }
    cum[i] = local[i]! + Math.max(0, best);
    back[i] = best > 0 ? arg : -1;
  }

  // The last beat is the latest local maximum of the cumulative score that is still strong.
  const maxima: number[] = [];
  for (let i = 1; i < n - 1; i++) if (cum[i]! > cum[i - 1]! && cum[i]! >= cum[i + 1]!) maxima.push(i);
  if (maxima.length === 0) return [];
  const threshold = 0.5 * median(maxima.map((i) => cum[i]!));
  let last = maxima[maxima.length - 1]!;
  for (let k = maxima.length - 1; k >= 0; k--) {
    if (cum[maxima[k]!]! >= threshold) {
      last = maxima[k]!;
      break;
    }
  }
  const beats: number[] = [];
  for (let i = last; i >= 0; i = back[i]!) beats.push(i);
  beats.reverse();

  // Trim weak beats at both ends: silence and fades produce extrapolated beats with no onsets.
  const rmsLocal = Math.sqrt(mean(beats.map((b) => local[b]! ** 2)));
  const keep = (b: number) => local[b]! >= 0.5 * rmsLocal;
  let start = 0;
  let end = beats.length;
  while (start < end && !keep(beats[start]!)) start++;
  while (end > start && !keep(beats[end - 1]!)) end--;
  return beats.slice(start, end);
}

/**
 * Turns beat frames into Beats with strength, bar position and an accent flag.
 * The bar phase assumes 4/4 and picks the phase whose beats carry the most low
 * band energy plus onset strength (kick drums usually mark downbeats).
 */
export function describeBeats(frames: number[], onset: Float32Array, low: Float32Array, hopSec: number): Beat[] {
  if (frames.length === 0) return [];
  const peakNear = (curve: Float32Array, f: number) => {
    let v = 0;
    for (let k = Math.max(0, f - 2); k <= Math.min(curve.length - 1, f + 2); k++) v = Math.max(v, curve[k]!);
    return v;
  };
  const raw = frames.map((f) => peakNear(onset, f));
  const ref = percentile(raw, 95) || 1;
  const strengths = raw.map((v) => clamp01(v / ref));

  let phase: number | null = null;
  if (frames.length >= 8) {
    const lowAt = frames.map((f) => peakNear(low, f));
    const totals = [0, 0, 0, 0];
    frames.forEach((_, i) => (totals[i % 4]! += lowAt[i]! + strengths[i]!));
    phase = totals.indexOf(Math.max(...totals));
  }

  return frames.map((f, i) => {
    const barPosition = phase === null ? null : (((i - phase) % 4) + 4) % 4 + 1;
    const strength = strengths[i]!;
    return { time: f * hopSec, strength, barPosition, isStrong: barPosition === 1 || strength >= 0.85 };
  });
}
