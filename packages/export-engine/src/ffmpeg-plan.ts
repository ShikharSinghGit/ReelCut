import type { ExportSettings } from '@reelai/shared-types';

/**
 * FFmpeg.wasm command lines for the compatibility engine. Frames arrive as
 * JPEG images and are encoded in short segments, so the wasm heap only ever
 * holds a few seconds of frames; the segments are then joined without
 * re-encoding and the mixed audio is added.
 */

/** Seconds of frames per encoded segment. */
export const SEGMENT_SEC = 2;

export const frameFile = (index: number) => `f${String(index).padStart(6, '0')}.jpg`;
export const segmentFile = (n: number) => `seg${String(n).padStart(4, '0')}.mp4`;

/** Encodes frames frameFile(0..count-1) into one H.264 segment. */
export function segmentArgs(settings: ExportSettings, n: number): string[] {
  const fps = String(settings.fps);
  const kbps = Math.round(settings.videoBitrate / 1000);
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-framerate', fps,
    '-start_number', '0',
    '-i', 'f%06d.jpg',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-b:v', `${kbps}k`,
    '-maxrate', `${Math.round(kbps * 1.5)}k`,
    '-bufsize', `${kbps * 2}k`,
    '-pix_fmt', 'yuv420p',
    '-profile:v', 'high',
    '-g', String(settings.fps * 2),
    // Segments are joined later, so each must start with a key frame and use the same time base.
    '-video_track_timescale', String(settings.fps * 1000),
    '-r', fps,
    segmentFile(n),
  ];
}

/** concat-demuxer list for the segments. */
export function concatList(segments: number): string {
  return Array.from({ length: segments }, (_, n) => `file '${segmentFile(n)}'`).join('\n') + '\n';
}

/** Joins the segments without re-encoding and adds AAC audio from audio.wav (if any). */
export function finalArgs(settings: ExportSettings, withAudio: boolean, durationSec: number): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'concat', '-safe', '0', '-i', 'list.txt',
    ...(withAudio ? ['-i', 'audio.wav'] : []),
    '-map', '0:v:0',
    ...(withAudio ? ['-map', '1:a:0', '-c:a', 'aac', '-b:a', `${Math.round(settings.audioBitrate / 1000)}k`, '-ar', String(settings.audioSampleRate)] : []),
    '-c:v', 'copy',
    '-t', durationSec.toFixed(3),
    '-movflags', '+faststart',
    'out.mp4',
  ];
}
