import type { ExportSettings, ExportVerification, MediaMetadata, VerificationCheck } from '@reelai/shared-types';

export interface Expected {
  settings: ExportSettings;
  width: number;
  height: number;
  durationSec: number;
  hasAudio: boolean;
}

const CODEC_NAMES: Record<string, string[]> = { h264: ['avc', 'h264'], hevc: ['hevc', 'h265'], vp9: ['vp9'], av1: ['av1'], aac: ['aac', 'mp4a'], opus: ['opus'] };
const matches = (actual: string | null, want: string) => !!actual && (CODEC_NAMES[want] ?? [want]).some((n) => actual.toLowerCase().startsWith(n));

/**
 * Compares what was read back from the file with what was asked for.
 * `playable` is the result of playing the file in the browser (null if not tried).
 */
export function checkOutput(meta: MediaMetadata | null, expected: Expected, playable: { ok: boolean; detail: string } | null): ExportVerification {
  const checks: VerificationCheck[] = [];
  if (!meta || meta.kind !== 'video') {
    checks.push({ label: 'Readable file', ok: false, detail: 'The file could not be read back as a video.' });
    return { ok: false, checks, probed: null };
  }
  checks.push({ label: 'Container', ok: meta.container === expected.settings.container, detail: meta.container.toUpperCase() });
  checks.push({ label: 'Video codec', ok: matches(meta.codec, expected.settings.videoCodec), detail: meta.codec ?? 'unknown' });
  checks.push({ label: 'Resolution', ok: meta.width === expected.width && meta.height === expected.height, detail: `${meta.width}×${meta.height}` });
  // One frame of rounding, plus encoder priming and padding on the audio track.
  const tolerance = 1 / expected.settings.fps + 0.12;
  checks.push({
    label: 'Length',
    ok: Math.abs(meta.durationSec - expected.durationSec) <= tolerance,
    detail: `${meta.durationSec.toFixed(2)} s (timeline ${expected.durationSec.toFixed(2)} s)`,
  });
  if (expected.hasAudio) checks.push({ label: 'Audio', ok: !!meta.audio && matches(meta.audio.codec, expected.settings.audioCodec), detail: meta.audio ? `${meta.audio.codec ?? 'unknown'}, ${meta.audio.sampleRate} Hz` : 'missing' });
  if (playable) checks.push({ label: 'Plays in this browser', ok: playable.ok, detail: playable.detail });
  return {
    ok: checks.every((c) => c.ok),
    checks,
    probed: { durationSec: meta.durationSec, width: meta.width, height: meta.height, videoCodec: meta.codec, audioCodec: meta.audio?.codec ?? null },
  };
}
