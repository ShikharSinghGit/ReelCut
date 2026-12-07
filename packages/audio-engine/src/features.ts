import Meyda from 'meyda';
import { throwIfAborted, type JobOptions } from '@reelai/shared-types';

export const FRAME_SIZE = 1024;
export const HOP_SIZE = 512;

/** Frequency bands, in Hz. Bass energy is measured here and is unrelated to tempo. */
export const BANDS = { low: [20, 250], mid: [250, 4000], high: [4000, 11_025] } as const;

export interface FrameFeatures {
  sampleRate: number;
  hopSec: number;
  frameCount: number;
  rms: Float32Array;
  /** Hz */
  centroid: Float32Array;
  /** Hz */
  rolloff: Float32Array;
  /** Band power (sum of squared magnitudes), not normalised. */
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  /** Half-wave-rectified flux of log band energies over log-spaced bands, with bass emphasis. */
  flux: Float32Array;
  /** Row-major frameCount × 12 pitch-class energy, each frame scaled to max 1. */
  chroma: Float32Array;
}

/** Log-spaced bands for onset detection, so each octave counts about equally regardless of its FFT bin count. */
export const ONSET_BANDS = 24;
const ONSET_MIN_HZ = 30;
/** Bands centred below this are weighted up: kicks and bass carry the beat in most music. */
const BASS_EMPHASIS_HZ = 250;

function onsetBandMap(sampleRate: number): { bandOfBin: Int16Array; weights: Float32Array; count: number } {
  const binHz = sampleRate / FRAME_SIZE;
  const maxHz = sampleRate / 2;
  const bandOfBin = new Int16Array(FRAME_SIZE / 2).fill(-1);
  const ratio = Math.log(maxHz / ONSET_MIN_HZ) / ONSET_BANDS;
  let count = 0;
  let lastBand = -1;
  const centers: number[] = [];
  for (let k = 1; k < FRAME_SIZE / 2; k++) {
    const hz = k * binHz;
    if (hz < ONSET_MIN_HZ) continue;
    const raw = Math.min(ONSET_BANDS - 1, Math.floor(Math.log(hz / ONSET_MIN_HZ) / ratio));
    // Low bands narrower than one bin merge into the next band that has bins.
    if (raw !== lastBand) {
      lastBand = raw;
      centers.push(hz);
      count += 1;
    }
    bandOfBin[k] = count - 1;
  }
  const weights = Float32Array.from(centers, (hz) => (hz < BASS_EMPHASIS_HZ ? 2 : 1));
  return { bandOfBin, weights, count };
}

function bandBins(sampleRate: number, [lo, hi]: readonly [number, number]): [number, number] {
  const binHz = sampleRate / FRAME_SIZE;
  return [Math.max(1, Math.ceil(lo / binHz)), Math.min(FRAME_SIZE / 2 - 1, Math.floor(hi / binHz))];
}

/**
 * Runs Meyda over centred frames, so frame i describes time i × hopSec.
 * Meyda computes the FFT once per frame for all requested features. Band
 * energies and flux are derived from the same magnitude spectrum.
 */
export function extractFeatures(pcm: Float32Array, sampleRate: number, options: JobOptions = {}): FrameFeatures {
  const { signal, onProgress } = options;
  Meyda.bufferSize = FRAME_SIZE;
  Meyda.sampleRate = sampleRate;
  Meyda.windowingFunction = 'hanning';
  Meyda.chromaBands = 12;

  const frameCount = Math.floor(pcm.length / HOP_SIZE) + 1;
  const half = FRAME_SIZE / 2;
  const out: FrameFeatures = {
    sampleRate,
    hopSec: HOP_SIZE / sampleRate,
    frameCount,
    rms: new Float32Array(frameCount),
    centroid: new Float32Array(frameCount),
    rolloff: new Float32Array(frameCount),
    low: new Float32Array(frameCount),
    mid: new Float32Array(frameCount),
    high: new Float32Array(frameCount),
    flux: new Float32Array(frameCount),
    chroma: new Float32Array(frameCount * 12),
  };
  const ranges = { low: bandBins(sampleRate, BANDS.low), mid: bandBins(sampleRate, BANDS.mid), high: bandBins(sampleRate, BANDS.high) };
  const binHz = sampleRate / FRAME_SIZE;
  const frame = new Float32Array(FRAME_SIZE);
  const onsetBands = onsetBandMap(sampleRate);
  const bandEnergy = new Float32Array(onsetBands.count);
  let prevLog = new Float32Array(onsetBands.count);
  let curLog = new Float32Array(onsetBands.count);

  for (let f = 0; f < frameCount; f++) {
    if ((f & 1023) === 0) {
      throwIfAborted(signal);
      onProgress?.({ fraction: f / frameCount, stage: 'Measuring spectrum' });
    }
    // Centre the frame on f × hop, zero-padding past the edges.
    const start = f * HOP_SIZE - half;
    frame.fill(0);
    const from = Math.max(0, start);
    const to = Math.min(pcm.length, start + FRAME_SIZE);
    if (to > from) frame.set(pcm.subarray(from, to), from - start);

    const features = Meyda.extract(['rms', 'spectralCentroid', 'spectralRolloff', 'chroma', 'amplitudeSpectrum'], frame);
    if (!features) continue;
    const amp = features.amplitudeSpectrum!;
    out.rms[f] = features.rms ?? 0;
    // Meyda returns the centroid as a bin index. Convert to Hz.
    const centroidBin = features.spectralCentroid ?? 0;
    out.centroid[f] = Number.isFinite(centroidBin) ? centroidBin * binHz : 0;
    out.rolloff[f] = features.spectralRolloff ?? 0;
    const chroma = features.chroma ?? [];
    for (let c = 0; c < 12; c++) out.chroma[f * 12 + c] = Number.isFinite(chroma[c]) ? chroma[c]! : 0;

    for (const band of ['low', 'mid', 'high'] as const) {
      const [lo, hi] = ranges[band];
      let power = 0;
      for (let k = lo; k <= hi; k++) power += amp[k]! * amp[k]!;
      out[band][f] = power;
    }

    bandEnergy.fill(0);
    for (let k = 0; k < half; k++) {
      const band = onsetBands.bandOfBin[k]!;
      if (band >= 0) bandEnergy[band]! += amp[k]! * amp[k]!;
    }
    let flux = 0;
    for (let b = 0; b < onsetBands.count; b++) {
      const v = Math.log1p(bandEnergy[b]!);
      curLog[b] = v;
      if (f > 0) flux += onsetBands.weights[b]! * Math.max(0, v - prevLog[b]!);
    }
    out.flux[f] = flux;
    [prevLog, curLog] = [curLog, prevLog];
  }
  return out;
}
