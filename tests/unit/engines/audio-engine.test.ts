import { describe, expect, it } from 'vitest';
import {
  analyzeAudio,
  analyzeAudioFile,
  ANALYSIS_SAMPLE_RATE,
  decodeToMono,
  extractFeatures,
  resample,
  StreamingResampler,
} from '@reelai/audio-engine';
import type { MediaId } from '@reelai/shared-types';
import { addHat, addKick, beatTimes, drumLoop, encodeWav, quietThenDrop } from '../../fixtures/audio';
import { createWav } from '../../fixtures/wav';

const sr = ANALYSIS_SAMPLE_RATE;
const id = 'media-1' as MediaId;
const sine = (hz: number, seconds: number, rate: number, amp = 1) =>
  Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));
const rms = (x: Float32Array, from = 0, to = x.length) => Math.sqrt(x.subarray(from, to).reduce((a, v) => a + v * v, 0) / (to - from));

describe('tempo and beats', () => {
  it.each([90, 120, 128, 140, 174])('finds %i BPM with high confidence', (bpm) => {
    const a = analyzeAudio(drumLoop({ sampleRate: sr, seconds: 20 }, bpm), sr, id);
    expect(a.bpm).not.toBeNull();
    expect(Math.abs(a.bpm! - bpm)).toBeLessThan(1.5);
    expect(a.bpmConfidence).toBeGreaterThan(0.8);
  });

  it('places beats on the kicks, not the off-beat hats', () => {
    const kicks = beatTimes(120, 0, 20);
    const a = analyzeAudio(drumLoop({ sampleRate: sr, seconds: 20 }, 120), sr, id);
    const inner = kicks.filter((t) => t > 1 && t < 19);
    const matched = inner.filter((k) => a.beats.some((b) => Math.abs(b.time - k) < 0.035));
    expect(matched.length / inner.length).toBeGreaterThan(0.9);
    for (const beat of a.beats) expect(Math.min(...kicks.map((k) => Math.abs(k - beat.time)))).toBeLessThan(0.035);
  });

  it('marks accented downbeats as bar position 1', () => {
    const out = new Float32Array(sr * 20);
    beatTimes(120, 0, 20).forEach((t, i) => {
      addKick(out, sr, t, i % 4 === 0 ? 0.95 : 0.35);
      addHat(out, sr, t + 0.25);
    });
    const a = analyzeAudio(out, sr, id);
    const downbeats = a.beats.filter((b) => b.barPosition === 1);
    expect(downbeats.length).toBeGreaterThan(5);
    // Accented kicks fall every 2 s, at multiples of 2.
    for (const b of downbeats) expect(Math.abs(b.time / 2 - Math.round(b.time / 2))).toBeLessThan(0.02);
    expect(downbeats.every((b) => b.isStrong)).toBe(true);
  });

  it('reports low confidence for irregular hits', () => {
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const out = new Float32Array(sr * 20);
    for (let t = 0.2; t < 19.5; t += 0.15 + rand() * 1.2) addKick(out, sr, t);
    expect(analyzeAudio(out, sr, id).bpmConfidence).toBeLessThan(0.3);
  });

  it('handles silence without inventing beats', () => {
    const a = analyzeAudio(new Float32Array(sr * 5), sr, id);
    expect(a.bpm).toBeNull();
    expect(a.beats).toEqual([]);
    expect(a.events.filter((e) => e.kind === 'bass-drop')).toEqual([]);
    expect(a.sections.length).toBeGreaterThanOrEqual(1);
  });
});

describe('events and sections', () => {
  const a = analyzeAudio(quietThenDrop({ sampleRate: sr, seconds: 30 }, 120, 12), sr, id);

  it('detects the bass drop on the beat where the groove enters', () => {
    const drops = a.events.filter((e) => e.kind === 'bass-drop');
    expect(drops).toHaveLength(1);
    expect(Math.abs(drops[0]!.time - 12)).toBeLessThan(0.1);
  });

  it('finds a bass peak for each kick and no beats in the quiet intro', () => {
    const peaks = a.events.filter((e) => e.kind === 'bass-peak');
    expect(peaks.length).toBeGreaterThanOrEqual(30);
    expect(peaks.every((p) => p.time > 11.9)).toBe(true);
    expect(a.beats.every((b) => b.time > 11.9)).toBe(true);
  });

  it('splits the track at the drop and labels both sections from their energy', () => {
    expect(a.sections).toHaveLength(2);
    const [intro, drop] = a.sections;
    expect(['intro', 'quiet']).toContain(intro!.kind);
    expect(drop!.kind).toBe('drop');
    expect(Math.abs(drop!.start - 12)).toBeLessThan(0.3);
    expect(drop!.energy).toBeGreaterThan(intro!.energy + 0.4);
    expect(a.sections.at(-1)!.end).toBeCloseTo(30, 1);
    expect(a.sectionChroma).toHaveLength(2);
  });
});

describe('spectral features', () => {
  it('reports the spectral centroid in Hz, not FFT bins', () => {
    const f = extractFeatures(sine(1000, 1, sr), sr);
    const mid = f.centroid.slice(5, -5);
    const avg = mid.reduce((a, v) => a + v, 0) / mid.length;
    expect(Math.abs(avg - 1000)).toBeLessThan(60);
  });

  it('puts kick energy in the low band and hat energy in the high band', () => {
    const kick = new Float32Array(sr);
    const hat = new Float32Array(sr);
    addKick(kick, sr, 0.1);
    addHat(hat, sr, 0.1);
    const sum = (x: Float32Array) => x.reduce((a, v) => a + v, 0);
    const k = extractFeatures(kick, sr);
    const h = extractFeatures(hat, sr);
    expect(sum(k.low)).toBeGreaterThan(20 * sum(k.high));
    expect(sum(h.high)).toBeGreaterThan(20 * sum(h.low));
  });

  it('maps octaves to the same chroma bin and other notes to different bins', () => {
    const peakBin = (hz: number) => {
      const f = extractFeatures(sine(hz, 0.5, sr), sr);
      const frame = 5;
      const c = Array.from(f.chroma.subarray(frame * 12, frame * 12 + 12));
      return c.indexOf(Math.max(...c));
    };
    expect(peakBin(440)).toBe(peakBin(880));
    expect(peakBin(440)).not.toBe(peakBin(523.25));
  });
});

describe('resampling', () => {
  it('keeps in-band tones and removes tones above the new Nyquist frequency', () => {
    const pass = resample(sine(1000, 1, 48_000), 48_000, sr);
    const stop = resample(sine(15_000, 1, 48_000), 48_000, sr);
    expect(pass.length).toBe(Math.round(sr));
    expect(rms(pass, 200, -200 + pass.length)).toBeCloseTo(Math.SQRT1_2, 1);
    expect(rms(stop, 200, -200 + stop.length)).toBeLessThan(0.03);
  });

  it('gives the same result whether the input arrives in one piece or in chunks', () => {
    const input = sine(330, 0.5, 44_100);
    const whole = resample(input, 44_100, sr);
    const streaming = new StreamingResampler(44_100, sr);
    for (let i = 0; i < input.length; ) {
      const size = 37 + ((i * 7) % 1900);
      streaming.push(input.subarray(i, i + size));
      i += size;
    }
    const chunked = streaming.finish();
    expect(chunked.length).toBe(whole.length);
    let maxDiff = 0;
    for (let i = 0; i < whole.length; i++) maxDiff = Math.max(maxDiff, Math.abs(whole[i]! - chunked[i]!));
    expect(maxDiff).toBeLessThan(1e-5);
  });
});

describe('file decoding', () => {
  it('decodes a stereo 48 kHz WAV to mono at the analysis rate', async () => {
    const pcm = await decodeToMono(new Blob([createWav({ seconds: 2, sampleRate: 48_000, channels: 2 })]));
    expect(pcm.sampleRate).toBe(sr);
    expect(Math.abs(pcm.samples.length - 2 * sr)).toBeLessThan(sr * 0.01);
  });

  it('analyses a WAV file end to end, with monotonic progress', async () => {
    const wav = encodeWav(drumLoop({ sampleRate: 44_100, seconds: 12 }, 124), 44_100);
    const progress: number[] = [];
    const a = await analyzeAudioFile(new Blob([wav]), id, { onProgress: (p) => p.fraction !== null && progress.push(p.fraction) });
    expect(Math.abs(a.bpm! - 124)).toBeLessThan(1.5);
    expect(a.mediaId).toBe(id);
    expect(a.waveform.min.length).toBe(Math.ceil(12 * 50));
    expect(Math.max(...a.waveform.max)).toBeGreaterThan(0.5);
    expect(progress.at(-1)).toBe(1);
    expect(progress.every((p, i) => i === 0 || p >= progress[i - 1]!)).toBe(true);
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const wav = encodeWav(drumLoop({ sampleRate: 22_050, seconds: 2 }, 120), 22_050);
    await expect(analyzeAudioFile(new Blob([wav]), id, { signal: controller.signal })).rejects.toMatchObject({ code: 'cancelled' });
  });
});
