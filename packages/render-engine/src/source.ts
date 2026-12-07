import type { FrameSource } from './compositor';

/**
 * Pixel size of a frame source, or null if it has no frame yet (a video
 * element before its first frame has decoded).
 */
export function sourceSize(source: FrameSource): { width: number; height: number } | null {
  let width = 0;
  let height = 0;
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    if (source.readyState < 2) return null;
    width = source.videoWidth;
    height = source.videoHeight;
  } else if (typeof VideoFrame !== 'undefined' && source instanceof VideoFrame) {
    width = source.displayWidth;
    height = source.displayHeight;
  } else if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    width = source.naturalWidth;
    height = source.naturalHeight;
  } else {
    const s = source as { width?: number; height?: number };
    width = s.width ?? 0;
    height = s.height ?? 0;
  }
  return width > 0 && height > 0 ? { width, height } : null;
}
