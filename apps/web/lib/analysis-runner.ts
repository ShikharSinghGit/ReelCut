import {
  AppError,
  type AudioAnalysis,
  type JobProgress,
  type MediaId,
  type VideoAnalysis,
} from '@reelai/shared-types';
import type { AudioAnalysisRequest, VideoAnalysisRequest } from './analysis-protocol';
import { getServices } from './services';
import { runWorkerJob } from './worker-job';

export type AnalysisKind = 'audio' | 'video';

interface RunOptions {
  signal: AbortSignal;
  onProgress: (progress: JobProgress) => void;
}

interface AnalysisRunOptions extends RunOptions {
  /** Re-analyse even if a current result is already stored. */
  force: boolean;
}

const audioWorker = () => new Worker(new URL('../workers/audio-analysis.worker.ts', import.meta.url), { type: 'module', name: 'audio-analysis' });
const videoWorker = () => new Worker(new URL('../workers/video-analysis.worker.ts', import.meta.url), { type: 'module', name: 'video-analysis' });

/** Scales a sub-step's progress into a slice of the overall bar. */
const slice = (onProgress: RunOptions['onProgress'], from: number, to: number) => (p: JobProgress) =>
  onProgress({ stage: p.stage, fraction: p.fraction === null ? null : from + (to - from) * p.fraction });

/**
 * Fallback decode with the Web Audio API, for codecs the worker cannot decode
 * (no WebCodecs AudioDecoder support). decodeAudioData is asynchronous and
 * native, and resamples to the context rate, so the main thread does little work.
 */
async function decodeWithWebAudio(file: Blob, signal: AbortSignal): Promise<{ pcm: Float32Array; sampleRate: number }> {
  const { ANALYSIS_SAMPLE_RATE, downmixAndResample } = await import('@reelai/audio-engine');
  const context = new OfflineAudioContext(1, 1, ANALYSIS_SAMPLE_RATE);
  let decoded: AudioBuffer;
  try {
    decoded = await context.decodeAudioData(await file.arrayBuffer());
  } catch (error) {
    throw new AppError('not-decodable', 'This browser cannot decode the audio in this file.', { cause: error });
  }
  if (signal.aborted) throw new AppError('cancelled', 'Analysis was cancelled.');
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, c) => decoded.getChannelData(c));
  return { pcm: downmixAndResample(channels, decoded.sampleRate), sampleRate: ANALYSIS_SAMPLE_RATE };
}

async function analyzeAudioMedia(mediaId: MediaId, file: Blob, { signal, onProgress }: RunOptions): Promise<AudioAnalysis> {
  try {
    return await runWorkerJob<AudioAnalysisRequest, AudioAnalysis>({ create: audioWorker, request: { kind: 'file', mediaId, file }, signal, onProgress });
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'not-decodable') throw error;
  }
  onProgress({ fraction: null, stage: 'Decoding with Web Audio' });
  const { pcm, sampleRate } = await decodeWithWebAudio(file, signal);
  return runWorkerJob<AudioAnalysisRequest, AudioAnalysis>({
    create: audioWorker,
    request: { kind: 'pcm', mediaId, pcm, sampleRate },
    transfer: [pcm.buffer],
    signal,
    onProgress: slice(onProgress, 0.3, 1),
  });
}

async function analyzeVideoMedia(mediaId: MediaId, file: Blob, { signal, onProgress }: RunOptions): Promise<VideoAnalysis> {
  try {
    return await runWorkerJob<VideoAnalysisRequest, VideoAnalysis>({ create: videoWorker, request: { mediaId, file }, signal, onProgress });
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'not-decodable') throw error;
  }
  // No WebCodecs decoder: seek a <video> element instead. It is slower and samples more sparsely, but works in every browser.
  const { analyzeVideoWithElement } = await import('@reelai/video-engine');
  const { repo } = await getServices();
  const durationHint = (await repo.getMedia(mediaId)).metadata.durationSec;
  return analyzeVideoWithElement(file, mediaId, {
    signal,
    durationHint,
    onProgress: (p) => onProgress({ ...p, stage: `${p.stage} (compatibility mode)` }),
  });
}

/** Loads the stored media, analyses it with the right engine, and saves the result. Skips media that already has a current analysis. */
export async function runAnalysis(kind: AnalysisKind, mediaId: MediaId, options: AnalysisRunOptions): Promise<void> {
  const { repo } = await getServices();
  if (!options.force) {
    const existing = kind === 'audio' ? await repo.getAudioAnalysis(mediaId) : await repo.getVideoAnalysis(mediaId);
    if (existing) return;
  }
  const file = await repo.getMediaBlob(mediaId);
  if (!file) throw new AppError('not-found', 'The media file is missing from browser storage. Re-link it, then try again.');
  if (kind === 'audio') await repo.putAudioAnalysis(await analyzeAudioMedia(mediaId, file, options));
  else await repo.putVideoAnalysis(await analyzeVideoMedia(mediaId, file, options));
}
