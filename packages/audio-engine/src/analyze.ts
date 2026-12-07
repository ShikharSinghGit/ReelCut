import {
  AUDIO_ANALYZER_VERSION,
  throwIfAborted,
  type AudioAnalysis,
  type JobOptions,
  type JobProgress,
  type MediaId,
} from '@reelai/shared-types';
import { decodeToMono } from './decode';
import { normalizeByPercentile } from './dsp';
import { extractFeatures } from './features';
import { detectEvents, detectSections, sectionChroma } from './structure';
import { describeBeats, estimateTempo, onsetEnvelope, trackBeats } from './tempo';

export const WAVEFORM_PEAKS_PER_SECOND = 50;

/** Min and max sample per bucket, for drawing a waveform at any zoom down to 1/peaksPerSecond. */
export function computeWaveform(pcm: Float32Array, sampleRate: number, peaksPerSecond = WAVEFORM_PEAKS_PER_SECOND) {
  const bucket = Math.max(1, Math.round(sampleRate / peaksPerSecond));
  const count = Math.ceil(pcm.length / bucket);
  const min = new Float32Array(count);
  const max = new Float32Array(count);
  for (let b = 0; b < count; b++) {
    let lo = 0;
    let hi = 0;
    const end = Math.min(pcm.length, (b + 1) * bucket);
    for (let i = b * bucket; i < end; i++) {
      const v = pcm[i]!;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[b] = lo;
    max[b] = hi;
  }
  return { peaksPerSecond: sampleRate / bucket, min, max };
}

/** Maps a stage's own 0 to 1 progress into its slice of the overall job. */
function stage(onProgress: JobOptions['onProgress'], from: number, to: number) {
  return (p: JobProgress) => onProgress?.({ stage: p.stage, fraction: p.fraction === null ? null : from + (to - from) * p.fraction });
}

/** Full analysis of mono PCM. Pure CPU work, safe to run in a worker. */
export function analyzeAudio(pcm: Float32Array, sampleRate: number, mediaId: MediaId, options: JobOptions = {}): AudioAnalysis {
  const { signal, onProgress } = options;
  const durationSec = pcm.length / sampleRate;
  const f = extractFeatures(pcm, sampleRate, { signal, onProgress: stage(onProgress, 0, 0.75) });
  throwIfAborted(signal);

  onProgress?.({ fraction: 0.78, stage: 'Finding the beat' });
  const onset = onsetEnvelope(f.flux, f.hopSec);
  const tempo = estimateTempo(onset, f.hopSec);
  const low = normalizeByPercentile(f.low);
  const mid = normalizeByPercentile(f.mid);
  const high = normalizeByPercentile(f.high);
  const rmsNorm = normalizeByPercentile(f.rms);
  const beats = tempo.bpm ? describeBeats(trackBeats(onset, f.hopSec, tempo.bpm), onset, low, f.hopSec) : [];
  throwIfAborted(signal);

  onProgress?.({ fraction: 0.88, stage: 'Mapping song structure' });
  const structure = { hopSec: f.hopSec, durationSec, rms: rmsNorm, low, mid, high, chroma: f.chroma, beats };
  const events = detectEvents(structure);
  const sections = detectSections(structure, events);
  const curve = (values: Float32Array) => ({ hopSec: f.hopSec, values });

  onProgress?.({ fraction: 1, stage: 'Done' });
  return {
    mediaId,
    analyzerVersion: AUDIO_ANALYZER_VERSION,
    durationSec,
    sampleRate,
    bpm: tempo.bpm === null ? null : Math.round(tempo.bpm * 10) / 10,
    bpmConfidence: Math.round(tempo.confidence * 100) / 100,
    beats,
    events,
    sections,
    curves: {
      rms: curve(f.rms),
      lowBand: curve(low),
      midBand: curve(mid),
      highBand: curve(high),
      spectralCentroid: curve(f.centroid),
      spectralRolloff: curve(f.rolloff),
      onsetStrength: curve(onset),
    },
    sectionChroma: sectionChroma(sections, f.chroma, f.hopSec, f.frameCount),
    waveform: computeWaveform(pcm, sampleRate),
  };
}

/** Decodes and analyses a file in one call. Throws 'not-decodable' when decoding must happen elsewhere. */
export async function analyzeAudioFile(file: Blob, mediaId: MediaId, options: JobOptions = {}): Promise<AudioAnalysis> {
  const { signal, onProgress } = options;
  const pcm = await decodeToMono(file, { signal, onProgress: stage(onProgress, 0, 0.35) });
  return analyzeAudio(pcm.samples, pcm.sampleRate, mediaId, { signal, onProgress: stage(onProgress, 0.35, 1) });
}

/** The typed-array buffers in an analysis, for zero-copy postMessage transfer. */
export function analysisTransferables(analysis: AudioAnalysis): ArrayBuffer[] {
  const arrays = [
    ...Object.values(analysis.curves).map((c) => c.values),
    analysis.waveform.min,
    analysis.waveform.max,
  ];
  return arrays.filter((a): a is Float32Array => a instanceof Float32Array).map((a) => a.buffer as ArrayBuffer);
}
