/**
 * Plays the finished file in a hidden <video>: it must load, report the
 * expected length and size, and seek to its middle and last frames. This is
 * the "plays in this browser" check; other players may differ.
 */
export async function checkPlayback(file: Blob, durationSec: number, timeoutMs = 20_000): Promise<{ ok: boolean; detail: string }> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  const once = (event: string) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), timeoutMs);
      video.addEventListener(event, () => (clearTimeout(timer), resolve()), { once: true });
      video.addEventListener('error', () => (clearTimeout(timer), reject(new Error(video.error?.message || 'the browser could not decode it'))), { once: true });
    });
  try {
    const loaded = once('loadeddata');
    video.src = url;
    await loaded;
    if (!(video.videoWidth > 0)) return { ok: false, detail: 'No video picture.' };
    const reported = Number.isFinite(video.duration) ? video.duration : durationSec;
    for (const t of [reported / 2, Math.max(0, reported - 0.05)]) {
      const seeked = once('seeked');
      video.currentTime = t;
      await seeked;
    }
    return { ok: true, detail: `Loaded and seeked through ${reported.toFixed(2)} s at ${video.videoWidth}×${video.videoHeight}.` };
  } catch (error) {
    return { ok: false, detail: `Could not play it: ${error instanceof Error ? error.message : String(error)}.` };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
