import type { AudioEvent, AudioSection, AudioSectionKind, Beat } from '@reelai/shared-types';
import { clamp01, mean, movingAverage, percentile, pickPeaks, slope, std } from './dsp';

export interface StructureInput {
  hopSec: number;
  durationSec: number;
  /** All 0 to 1, normalised over the track. */
  rms: Float32Array;
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  chroma: Float32Array;
  beats: Beat[];
}

const frames = (sec: number, hopSec: number) => Math.max(1, Math.round(sec / hopSec));

/** Moves a time to the nearest beat within maxDistance, preferring downbeats. */
export function snapToBeat(time: number, beats: Beat[], maxDistance: number): number {
  let best: Beat | null = null;
  let bestCost = Infinity;
  for (const beat of beats) {
    const d = Math.abs(beat.time - time);
    if (d > maxDistance) continue;
    const cost = d - (beat.barPosition === 1 ? maxDistance * 0.5 : 0);
    if (cost < bestCost) {
      bestCost = cost;
      best = beat;
    }
  }
  return best ? best.time : time;
}

/**
 * Detects bass peaks (short low-band hits such as kicks), bass drops (sustained
 * low-band and loudness jumps after a calmer stretch) and energy peaks
 * (loudest moments). Thresholds adapt to the local level, so quiet and loud
 * tracks both work.
 */
export function detectEvents(input: StructureInput): AudioEvent[] {
  const { hopSec, rms, low, beats } = input;
  const events: AudioEvent[] = [];

  const lowFast = movingAverage(low, frames(0.05, hopSec));
  const lowContext = movingAverage(lowFast, frames(1.5, hopSec));
  for (const i of pickPeaks(lowFast, frames(0.2, hopSec), (i) => Math.max(0.25, lowContext[i]! * 1.3 + 0.05), frames(0.1, hopSec))) {
    events.push({ time: i * hopSec, kind: 'bass-peak', strength: clamp01(lowFast[i]!) });
  }

  // Drop: compare the next 2 s with the previous 4 s, on low band and loudness together.
  // The envelopes are normalised by their own 95th percentile, so a groove of short
  // kicks reads as about 1 regardless of how much of each beat is silence.
  const envelope = (curve: Float32Array) => {
    const smooth = movingAverage(curve, frames(0.5, hopSec));
    const ref = percentile(smooth, 95) || 1;
    return smooth.map((v) => Math.min(1.5, v / ref));
  };
  const lowEnv = envelope(low);
  const rmsEnv = envelope(rms);
  const before = frames(4, hopSec);
  const after = frames(2, hopSec);
  const jump = new Float32Array(low.length);
  for (let i = before; i + after < low.length; i++) {
    const landed = mean(lowEnv, i, i + after);
    const lowGain = landed - mean(lowEnv, i - before, i);
    const rmsGain = mean(rmsEnv, i, i + after) - mean(rmsEnv, i - before, i);
    jump[i] = landed > 0.5 ? Math.min(lowGain, rmsGain + 0.15) : 0;
  }
  for (const i of pickPeaks(jump, frames(8, hopSec), () => 0.35, frames(0.5, hopSec))) {
    events.push({ time: snapToBeat(i * hopSec, beats, 0.3), kind: 'bass-drop', strength: clamp01(jump[i]! / 0.8) });
  }

  const loud = movingAverage(rms, frames(0.5, hopSec));
  const p90 = percentile(loud, 90);
  for (const i of pickPeaks(loud, frames(4, hopSec), () => p90, frames(0.5, hopSec))) {
    events.push({ time: i * hopSec, kind: 'energy-peak', strength: clamp01(loud[i]!) });
  }

  return events.sort((a, b) => a.time - b.time);
}

/** One feature vector per block: chroma plus weighted energy terms. */
function blockFeatures(input: StructureInput, blockSec: number): { vectors: Float32Array[]; energy: Float32Array } {
  const { hopSec, rms, low, mid, high, chroma } = input;
  const per = frames(blockSec, hopSec);
  const count = Math.ceil(rms.length / per);
  const vectors: Float32Array[] = [];
  const energy = new Float32Array(count);
  for (let b = 0; b < count; b++) {
    const s = b * per;
    const e = Math.min(rms.length, s + per);
    const v = new Float32Array(16);
    for (let f = s; f < e; f++) for (let c = 0; c < 12; c++) v[c]! += chroma[f * 12 + c]! / (e - s);
    energy[b] = mean(rms, s, e);
    v[12] = 2 * energy[b]!;
    v[13] = 2 * mean(low, s, e);
    v[14] = 2 * mean(mid, s, e);
    v[15] = 2 * mean(high, s, e);
    vectors.push(v);
  }
  return { vectors, energy };
}

function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : na === nb ? 1 : 0;
}

/**
 * Novelty from a Gaussian-tapered checkerboard kernel slid along the
 * self-similarity diagonal (Foote, 2000). Only the band near the diagonal is
 * computed, so cost is linear in track length.
 */
export function noveltyCurve(vectors: Float32Array[], halfWidth: number): Float32Array {
  const n = vectors.length;
  const out = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    let acc = 0;
    let norm = 0;
    for (let i = -halfWidth; i < halfWidth; i++) {
      for (let j = -halfWidth; j < halfWidth; j++) {
        const a = t + i;
        const b = t + j;
        if (a < 0 || b < 0 || a >= n || b >= n) continue;
        const sign = (i < 0) === (j < 0) ? 1 : -1;
        const taper = Math.exp(-0.5 * (((i + 0.5) / halfWidth) ** 2 + ((j + 0.5) / halfWidth) ** 2) * 4);
        acc += sign * taper * cosine(vectors[a]!, vectors[b]!);
        norm += taper;
      }
    }
    out[t] = norm ? Math.max(0, acc / norm) : 0;
  }
  return out;
}

/**
 * Splits the track into sections at novelty peaks and bass drops, snaps the
 * boundaries to beats, and labels each section from its energy, its trend
 * and its neighbours.
 */
export function detectSections(input: StructureInput, events: AudioEvent[]): AudioSection[] {
  const { durationSec, beats } = input;
  if (durationSec <= 0) return [];
  const blockSec = 0.5;
  const minSection = Math.min(6, Math.max(2, durationSec / 4));
  const { vectors, energy } = blockFeatures(input, blockSec);
  const novelty = noveltyCurve(vectors, Math.max(2, Math.round(4 / blockSec)));
  const threshold = mean(novelty) + 0.5 * std(novelty);

  const candidates: { time: number; weight: number }[] = pickPeaks(novelty, Math.round(minSection / blockSec), () => threshold, 2).map((b) => ({
    time: b * blockSec,
    weight: novelty[b]!,
  }));
  for (const drop of events.filter((e) => e.kind === 'bass-drop')) candidates.push({ time: drop.time, weight: Infinity });

  // Strongest first, keep boundaries at least minSection apart and away from the ends.
  candidates.sort((a, b) => b.weight - a.weight);
  const kept: number[] = [];
  for (const c of candidates) {
    const t = snapToBeat(c.time, beats, 0.5);
    if (t < minSection * 0.75 || t > durationSec - minSection * 0.75) continue;
    if (kept.every((k) => Math.abs(k - t) >= minSection)) kept.push(t);
  }
  const bounds = [0, ...kept.sort((a, b) => a - b), durationSec];

  const energyRef = percentile(energy, 95) || 1;
  const raw = bounds.slice(0, -1).map((start, i) => {
    const end = bounds[i + 1]!;
    const s = Math.floor(start / blockSec);
    const e = Math.max(s + 1, Math.ceil(end / blockSec));
    return {
      start,
      end,
      energy: clamp01(mean(energy, s, Math.min(e, energy.length)) / energyRef),
      // Energy change per second, relative to the track's loud level.
      trend: slope(energy, s, Math.min(e, energy.length)) / blockSec / energyRef,
    };
  });

  const dropStarts = events.filter((e) => e.kind === 'bass-drop').map((e) => e.time);
  return raw.map((sec, i): AudioSection => {
    const next = raw[i + 1];
    const last = i === raw.length - 1;
    let kind: AudioSectionKind;
    if (dropStarts.some((t) => Math.abs(t - sec.start) < 1)) kind = 'drop';
    else if (last && raw.length > 1 && sec.start > durationSec * 0.6 && (sec.energy < 0.45 || sec.trend < -0.02)) kind = 'outro';
    else if (i === 0 && next && next.energy > sec.energy + 0.15) kind = 'intro';
    else if (sec.energy < 0.3) kind = 'quiet';
    else if (next && sec.trend > 0.01 && next.energy > sec.energy + 0.1) kind = 'build-up';
    else kind = sec.energy >= 0.65 ? 'high' : 'main';
    return { start: sec.start, end: sec.end, kind, energy: sec.energy };
  });
}

/** Mean chroma per section, scaled to max 1. Describes harmonic content, not tempo. */
export function sectionChroma(sections: AudioSection[], chroma: Float32Array, hopSec: number, frameCount: number): number[][] {
  return sections.map((sec) => {
    const s = Math.min(frameCount - 1, Math.floor(sec.start / hopSec));
    const e = Math.min(frameCount, Math.max(s + 1, Math.ceil(sec.end / hopSec)));
    const acc = new Array<number>(12).fill(0);
    for (let f = s; f < e; f++) for (let c = 0; c < 12; c++) acc[c]! += chroma[f * 12 + c]!;
    const max = Math.max(...acc);
    return acc.map((v) => (max > 0 ? Math.round((v / max) * 1000) / 1000 : 0));
  });
}
