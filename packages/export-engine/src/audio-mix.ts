import { valueAt } from '@reelai/animation-engine';
import { activeTransition } from '@reelai/render-engine';
import { AppError, type MediaClip, type MediaId, type Timeline, type Track } from '@reelai/shared-types';
import { clipEnd, timelineDuration } from '@reelai/timeline-engine';

/** One clip's contribution to the mix. */
export interface AudioSpan {
  key: string;
  mediaId: MediaId;
  /** Timeline seconds the clip is heard, including the tail it plays under the next clip's transition. */
  start: number;
  end: number;
  clipStart: number;
  sourceStart: number;
  speed: number;
  /** Linear gain at a timeline time. */
  gain(t: number): number;
}

const AUDIBLE_TRACKS = new Set<Track['kind']>(['video', 'overlay', 'audio']);

/**
 * The clips that make sound, with their gain over time: clip volume
 * (keyframes included), and a crossfade when a transition joins two clips.
 * The same rules as render-engine's `audibleAt`, which drives the preview.
 */
export function audioSpans(timeline: Timeline): AudioSpan[] {
  const spans: AudioSpan[] = [];
  for (const track of timeline.tracks) {
    if (track.muted || !AUDIBLE_TRACKS.has(track.kind)) continue;
    track.clips.forEach((clip, i) => {
      if (clip.kind !== 'media' || clip.muted) return;
      const next = track.clips[i + 1];
      const tail = next && next.transitionIn && Math.abs(next.start - clipEnd(clip)) < 1e-3 ? next.transitionIn.durationSec : 0;
      const c = clip as MediaClip;
      spans.push({
        key: c.id,
        mediaId: c.mediaId,
        start: c.start,
        end: clipEnd(c) + tail,
        clipStart: c.start,
        sourceStart: c.sourceStart,
        speed: c.speed,
        gain: (t) => {
          if (t < c.start) return 0;
          if (t < clipEnd(c)) {
            const tr = activeTransition(track, c, t);
            return valueAt(c.volume, t - c.start) * (tr ? tr.progress : 1);
          }
          if (!next || t >= clipEnd(c) + tail) return 0;
          const tr = activeTransition(track, next, t);
          return tr ? valueAt(c.volume, c.duration) * (1 - tr.progress) : 0;
        },
      });
    });
  }
  return spans;
}

/** Decoded audio for part of a media file. `start` is the source time of the first sample. */
export interface Pcm {
  channels: Float32Array[];
  sampleRate: number;
  start: number;
}

export interface MixOptions {
  timeline: Timeline;
  sampleRate: number;
  /** Decodes [from, to) seconds of a media file's audio, or returns null if it has none. */
  getPcm: (mediaId: MediaId, from: number, to: number) => Promise<Pcm | null>;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

const BLOCK = 64;

/**
 * Mixes the timeline's audio to stereo at `sampleRate`. Each clip is decoded
 * for just the range it plays, resampled (speed changes shift pitch, as in the
 * preview) and added with its gain. The sum is limited to [-1, 1].
 * Returns planar channels covering the whole timeline.
 */
export async function mixAudio({ timeline, sampleRate, getPcm, signal, onProgress }: MixOptions): Promise<{ channels: [Float32Array, Float32Array]; warnings: string[] }> {
  const length = Math.max(1, Math.round(timelineDuration(timeline) * sampleRate));
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const spans = audioSpans(timeline);
  const warnings: string[] = [];
  for (const [n, span] of spans.entries()) {
    if (signal?.aborted) throw new AppError('cancelled', 'Export cancelled.');
    onProgress?.(n, spans.length);
    const from = span.sourceStart + (span.start - span.clipStart) * span.speed;
    const to = span.sourceStart + (span.end - span.clipStart) * span.speed;
    let pcm: Pcm | null;
    try {
      pcm = await getPcm(span.mediaId, from, to + 0.05);
    } catch (error) {
      if (error instanceof AppError && error.code === 'cancelled') throw error;
      warnings.push(`The sound of one clip could not be decoded and is silent in the export.`);
      continue;
    }
    if (!pcm || pcm.channels.length === 0) continue;
    const l = pcm.channels[0]!;
    const r = pcm.channels[1] ?? l;
    const srcRate = pcm.sampleRate;
    const first = Math.max(0, Math.ceil(span.start * sampleRate));
    const last = Math.min(length, Math.ceil(span.end * sampleRate));
    for (let j0 = first; j0 < last; j0 += BLOCK) {
      const j1 = Math.min(last, j0 + BLOCK);
      const g = span.gain((j0 + j1) / 2 / sampleRate);
      if (g <= 0) continue;
      for (let j = j0; j < j1; j++) {
        const t = j / sampleRate;
        const pos = (span.sourceStart + (t - span.clipStart) * span.speed - pcm.start) * srcRate;
        const i = Math.floor(pos);
        if (i < 0 || i >= l.length) continue;
        const f = pos - i;
        const i2 = Math.min(l.length - 1, i + 1);
        left[j]! += g * (l[i]! + (l[i2]! - l[i]!) * f);
        right[j]! += g * (r[i]! + (r[i2]! - r[i]!) * f);
      }
    }
  }
  onProgress?.(spans.length, spans.length);
  for (let i = 0; i < length; i++) {
    left[i] = Math.max(-1, Math.min(1, left[i]!));
    right[i] = Math.max(-1, Math.min(1, right[i]!));
  }
  return { channels: [left, right], warnings: [...new Set(warnings)] };
}

/** Whether the timeline has any clip that makes sound. */
export function hasAudibleClips(timeline: Timeline, hasAudio: (mediaId: MediaId) => boolean): boolean {
  return audioSpans(timeline).some((s) => hasAudio(s.mediaId));
}

/** 16-bit PCM WAV, interleaved, for FFmpeg's input. */
export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const n = channels.length;
  const frames = channels[0]?.length ?? 0;
  const bytes = new Uint8Array(44 + frames * n * 2);
  const v = new DataView(bytes.buffer);
  const text = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  text(0, 'RIFF');
  v.setUint32(4, 36 + frames * n * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, n, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * n * 2, true);
  v.setUint16(32, n * 2, true);
  v.setUint16(34, 16, true);
  text(36, 'data');
  v.setUint32(40, frames * n * 2, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < n; c++) {
      const s = Math.max(-1, Math.min(1, channels[c]![i]!));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return bytes;
}
