import { AppError, throwIfAborted } from '@reelai/shared-types';

export interface ThumbnailOptions {
  /** Time to capture, in seconds. Clamped into the clip. */
  atSec?: number;
  maxWidth?: number;
  quality?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * Captures one poster frame as a JPEG using a detached <video> element. The
 * browser decodes asynchronously, so this does not block the main thread, and
 * the object URL and element are always released. Browser-only.
 */
export async function captureThumbnail(file: Blob, options: ThumbnailOptions = {}): Promise<Blob> {
  const { atSec = 1, maxWidth = 480, quality = 0.78, signal, timeoutMs = 15_000 } = options;
  throwIfAborted(signal);
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  const cleanup = () => {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  };

  const waitFor = (event: keyof HTMLVideoElementEventMap) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new AppError('not-decodable', 'Timed out decoding the video.')), timeoutMs);
      const onAbort = () => reject(new AppError('cancelled', 'Thumbnail capture was cancelled.'));
      video.addEventListener(event, () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, { once: true });
      video.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new AppError('not-decodable', 'This browser cannot decode the video for preview.'));
      }, { once: true });
      signal?.addEventListener('abort', onAbort, { once: true });
    });

  try {
    const loaded = waitFor('loadeddata');
    video.src = url;
    await loaded;
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const target = Math.max(0, Math.min(atSec, duration > 0.2 ? duration - 0.1 : 0));
    if (target > 0) {
      const seeked = waitFor('seeked');
      video.currentTime = target;
      await seeked;
    }
    throwIfAborted(signal);
    const { videoWidth, videoHeight } = video;
    if (!videoWidth || !videoHeight) throw new AppError('not-decodable', 'The video has no decodable frames.');
    const scale = Math.min(1, maxWidth / videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(videoWidth * scale);
    canvas.height = Math.round(videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new AppError('unknown', 'Canvas 2D is unavailable.');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new AppError('unknown', 'Could not encode thumbnail.'))), 'image/jpeg', quality),
    );
  } finally {
    cleanup();
  }
}
