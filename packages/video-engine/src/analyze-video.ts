import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny';
import { AppError, throwIfAborted, type JobOptions, type MediaId, type VideoAnalysis } from '@reelai/shared-types';
import { FrameSequenceAnalyzer, planSampleRate, planSampleTimes } from './frame-analyzer';
import { analysisSize } from './frame-metrics';

type Canvas2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/**
 * Analyses a clip by decoding sampled frames with WebCodecs (through
 * mediabunny), scaled to analysis size by the decoder pipeline. Designed for
 * workers. Throws 'not-decodable' when WebCodecs or the codec is unavailable,
 * so the caller can fall back to analyzeVideoWithElement.
 */
export async function analyzeVideoFile(file: Blob, mediaId: MediaId, options: JobOptions = {}): Promise<VideoAnalysis> {
  const { signal, onProgress } = options;
  if (typeof VideoDecoder === 'undefined') throw new AppError('not-decodable', 'WebCodecs is not available here.');
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new AppError('corrupt-media', 'The file has no video track.');
    if (!(await track.canDecode())) throw new AppError('not-decodable', `No decoder for ${track.codec ?? 'this codec'} is available here.`);

    const durationSec = await input.computeDuration([track]);
    const firstTimestamp = await input.getFirstTimestamp([track]);
    const rate = planSampleRate(durationSec);
    const times = planSampleTimes(durationSec, rate);
    const { width, height } = analysisSize(await track.getDisplayWidth(), await track.getDisplayHeight());
    const sink = new CanvasSink(track, { width, height, fit: 'fill', poolSize: 2 });
    const analyzer = new FrameSequenceAnalyzer(mediaId, 'webcodecs');

    let index = 0;
    for await (const wrapped of sink.canvasesAtTimestamps(times.map((t) => t + firstTimestamp))) {
      throwIfAborted(signal);
      const planned = times[index++]!;
      if (!wrapped) continue;
      const ctx = wrapped.canvas.getContext('2d') as Canvas2D | null;
      if (!ctx) throw new AppError('unknown', 'Canvas 2D is unavailable in this context.');
      const image = ctx.getImageData(0, 0, width, height);
      analyzer.push(planned, image.data, width, height);
      if (index % 8 === 0) onProgress?.({ fraction: index / times.length, stage: 'Analysing frames' });
    }
    if (analyzer.sampleCount === 0) throw new AppError('not-decodable', 'No frames could be decoded.');
    onProgress?.({ fraction: 1, stage: 'Done' });
    return analyzer.finish(durationSec, rate);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('not-decodable', 'The video could not be decoded for analysis.', { cause: error });
  } finally {
    input.dispose();
  }
}

/**
 * The element fallback seeks once per sample, which is slow, so long clips are
 * sampled at 1 fps. Short clips still get about 12 samples (up to 4 fps), so a
 * few-second clip has enough frames to compare.
 */
const ELEMENT_MAX_RATE = 1;
const ELEMENT_MIN_SAMPLES = 12;
const ELEMENT_MAX_SAMPLES = 240;

export function elementSampleRate(durationSec: number): number {
  const wanted = Math.max(ELEMENT_MAX_RATE, ELEMENT_MIN_SAMPLES / durationSec);
  return Math.min(planSampleRate(durationSec), wanted, ELEMENT_MAX_SAMPLES / durationSec);
}

/**
 * Fallback for browsers without WebCodecs: seeks a detached <video> element
 * and reads each frame through a small canvas. Main thread only. Every step
 * awaits a seek, so the UI stays responsive between frames.
 */
export async function analyzeVideoWithElement(
  file: Blob,
  mediaId: MediaId,
  options: JobOptions & {
    /** Duration measured earlier (e.g. by probeMedia). Needed for files whose header has none, such as MediaRecorder WebM. */
    durationHint?: number;
  } = {},
): Promise<VideoAnalysis> {
  const { signal, onProgress, durationHint } = options;
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  const once = (event: 'loadedmetadata' | 'seeked', timeoutMs = 10_000) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new AppError('not-decodable', 'Timed out reading the video.')), timeoutMs);
      const done = () => {
        clearTimeout(timer);
        video.removeEventListener('error', fail);
        resolve();
      };
      const fail = () => {
        clearTimeout(timer);
        video.removeEventListener(event, done);
        reject(new AppError('not-decodable', 'This browser cannot decode the video.'));
      };
      video.addEventListener(event, done, { once: true });
      video.addEventListener('error', fail, { once: true });
    });

  try {
    const loaded = once('loadedmetadata');
    video.src = url;
    await loaded;
    let durationSec = video.duration;
    if (!Number.isFinite(durationSec) || durationSec <= 0) durationSec = durationHint ?? NaN;
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      // No duration in the header. Seeking far past the end makes the browser scan for the real one.
      const settled = once('seeked', 20_000);
      video.currentTime = 1e101;
      await settled;
      durationSec = video.duration;
    }
    if (!Number.isFinite(durationSec) || durationSec <= 0) throw new AppError('corrupt-media', 'The video has no measurable duration.');
    const rate = elementSampleRate(durationSec);
    const times = planSampleTimes(durationSec, rate);
    const { width, height } = analysisSize(video.videoWidth, video.videoHeight);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new AppError('unknown', 'Canvas 2D is unavailable.');
    const analyzer = new FrameSequenceAnalyzer(mediaId, 'element');

    for (const [i, time] of times.entries()) {
      throwIfAborted(signal);
      const seeked = once('seeked');
      video.currentTime = time;
      await seeked;
      ctx.drawImage(video, 0, 0, width, height);
      analyzer.push(time, ctx.getImageData(0, 0, width, height).data, width, height);
      onProgress?.({ fraction: (i + 1) / times.length, stage: 'Analysing frames' });
    }
    return analyzer.finish(durationSec, rate);
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
