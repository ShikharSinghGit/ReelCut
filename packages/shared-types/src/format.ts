import type { AspectRatio, ResolutionPreset } from './project';

const SHORT_EDGE: Record<ResolutionPreset, number> = {
  '720p': 720,
  '1080p': 1080,
  '1440p': 1440,
  '2160p': 2160,
};

export function aspectRatioValue(aspect: AspectRatio): number {
  const [w, h] = aspect.split(':').map(Number) as [number, number];
  return w / h;
}

/**
 * Output frame size for an aspect ratio and resolution preset. The preset sets
 * the short edge, and both edges are rounded to even numbers as H.264 requires.
 */
export function outputDimensions(aspect: AspectRatio, resolution: ResolutionPreset): { width: number; height: number } {
  const short = SHORT_EDGE[resolution];
  const ratio = aspectRatioValue(aspect);
  const even = (n: number) => Math.round(n / 2) * 2;
  if (ratio >= 1) return { width: even(short * ratio), height: short };
  return { width: short, height: even(short / ratio) };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

/** Formats seconds as m:ss, or h:mm:ss past an hour. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '-';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** m:ss.t with tenths, for shot boundaries where whole seconds are too coarse. */
export function formatPrecise(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '-';
  const tenths = Math.round(seconds * 10);
  const m = Math.floor(tenths / 600);
  const s = Math.floor((tenths % 600) / 10);
  return `${m}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}
