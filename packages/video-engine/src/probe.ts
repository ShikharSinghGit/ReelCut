import {
  ALL_FORMATS,
  BlobSource,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
} from 'mediabunny';
import {
  AppError,
  throwIfAborted,
  type AudioMetadata,
  type ContainerFormat,
  type JobOptions,
  type MediaMetadata,
  type VideoMetadata,
} from '@reelai/shared-types';
import { SNIFF_BYTES, sniffContainer } from './sniff';

const COMMON_FRAME_RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];

/** Rounds measured rates such as 29.9701 to the nearest standard rate when they are within 0.05%. */
export function normalizeFrameRate(fps: number): number {
  for (const common of COMMON_FRAME_RATES) {
    if (Math.abs(fps - common) / common < 0.0005) return common;
  }
  return Math.round(fps * 1000) / 1000;
}

const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await fn();
  } catch {
    return fallback;
  }
};

async function probeVideoTrack(
  track: InputVideoTrack,
  container: ContainerFormat,
  durationSec: number,
  audio: InputAudioTrack | null,
): Promise<VideoMetadata> {
  const [width, height, rotation, codec] = await Promise.all([
    track.getDisplayWidth(),
    track.getDisplayHeight(),
    track.getRotation(),
    track.getCodec(),
  ]);
  // Frame rate and bitrate read a sample of packets. Some streams make that fail; they stay unknown rather than guessed.
  const fpsMetrics = await safe(() => track.computeFrameRateMetrics({ targetPacketCount: 120 }), null);
  const stats = await safe(() => track.computePacketStats(120), null);
  // canDecode needs WebCodecs. Without it, preview uses the <video> element, which the UI checks separately.
  const decodable = await safe(() => track.canDecode(), false);
  const fps = fpsMetrics && Number.isFinite(fpsMetrics.bestGuessFrameRate) && fpsMetrics.bestGuessFrameRate > 0
    ? normalizeFrameRate(fpsMetrics.bestGuessFrameRate)
    : null;
  return {
    kind: 'video',
    container,
    durationSec,
    width,
    height,
    rotation,
    fps,
    codec,
    bitrate: stats && Number.isFinite(stats.averageBitrate) ? Math.round(stats.averageBitrate) : null,
    decodable,
    audio: audio
      ? {
          codec: await audio.getCodec(),
          sampleRate: await audio.getSampleRate(),
          channels: await audio.getNumberOfChannels(),
        }
      : null,
  };
}

async function probeAudioTrack(track: InputAudioTrack, container: ContainerFormat, durationSec: number): Promise<AudioMetadata> {
  const [codec, sampleRate, channels] = await Promise.all([
    track.getCodec(),
    track.getSampleRate(),
    track.getNumberOfChannels(),
  ]);
  const stats = await safe(() => track.computePacketStats(200), null);
  return {
    kind: 'audio',
    container,
    durationSec,
    codec,
    sampleRate,
    channels,
    bitrate: stats && Number.isFinite(stats.averageBitrate) ? Math.round(stats.averageBitrate) : null,
  };
}

/**
 * Reads container metadata without decoding frames. Only the header and a small
 * sample of packets are read, so this is cheap even for multi-GB files. Runs in
 * a worker or on the main thread.
 */
export async function probeMedia(file: Blob, options: JobOptions = {}): Promise<MediaMetadata> {
  const { signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.({ fraction: 0, stage: 'Reading header' });

  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  const sniffed = sniffContainer(head);
  if (!sniffed) throw new AppError('unsupported-format', 'This file is not a supported video or audio format.');

  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    if (!(await safe(() => input.canRead(), false))) {
      throw new AppError('corrupt-media', 'The file could not be read. It may be damaged or incomplete.');
    }
    throwIfAborted(signal);
    const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
    if (!video && !audio) throw new AppError('corrupt-media', 'The file contains no video or audio track.');

    onProgress?.({ fraction: 0.4, stage: 'Measuring duration' });
    const metadataDuration = await safe(() => input.getDurationFromMetadata(), null);
    const durationSec = metadataDuration && metadataDuration > 0 ? metadataDuration : await input.computeDuration();
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      throw new AppError('corrupt-media', 'The file has no measurable duration.');
    }
    throwIfAborted(signal);

    onProgress?.({ fraction: 0.7, stage: 'Reading streams' });
    const container: ContainerFormat = video ? sniffed.container : sniffed.container === 'mp4' ? 'm4a' : sniffed.container;
    const metadata = video
      ? await probeVideoTrack(video, container, durationSec, audio)
      : await probeAudioTrack(audio!, container, durationSec);
    onProgress?.({ fraction: 1, stage: 'Done' });
    return metadata;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('corrupt-media', 'The file could not be read. It may be damaged or incomplete.', { cause: error });
  } finally {
    input.dispose();
  }
}
