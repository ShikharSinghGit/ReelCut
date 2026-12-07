import { concatList, encodeWav, finalArgs, frameCount, frameFile, mixAudio, SEGMENT_SEC, segmentArgs, type ExportPhase, type Pcm } from '@reelai/export-engine';
import { AppError, type ExportSettings, type MediaAsset, type MediaId, type Timeline } from '@reelai/shared-types';
import { timelineDuration } from '@reelai/timeline-engine';
import { TimelinePlayer, type PlayerMedia } from '../editor/player';
import { PlaybackClock } from '../playback-clock';
import { FfmpegClient } from './ffmpeg-client';

export interface FfmpegJob {
  timeline: Timeline;
  settings: ExportSettings;
  width: number;
  height: number;
  media: { asset: MediaAsset; blob: Blob }[];
  signal?: AbortSignal;
  onProgress?: (p: { phase: ExportPhase; fraction: number; done: number; total: number }) => void;
}

const cancelled = () => new AppError('cancelled', 'Export cancelled.');
const JPEG_QUALITY = 0.92;

function toJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject) : reject(new AppError('unknown', 'Could not capture a frame.'))),
      'image/jpeg',
      JPEG_QUALITY,
    ),
  );
}

/**
 * The compatibility engine, for browsers without a usable WebCodecs encoder.
 * Frames are drawn on this page by the same player and compositor as the
 * preview, seeking each video element to the exact frame, then captured as
 * JPEG and encoded by FFmpeg.wasm (x264) in 2-second segments, so the wasm
 * heap never holds more than a few seconds of frames. Audio is decoded with
 * Web Audio, mixed by export-engine, and encoded to AAC by FFmpeg.
 *
 * It is slow (software encoding, one seek per frame) and the JPEG step adds a
 * little loss, but it works without any encoder in the browser.
 */
export async function renderWithFfmpeg(job: FfmpegJob): Promise<{ file: Blob; hasAudio: boolean; warnings: string[] }> {
  const { timeline, settings, width, height, signal } = job;
  const report = job.onProgress ?? (() => undefined);
  const durationSec = timelineDuration(timeline);
  const frames = frameCount(durationSec, settings.fps);
  const ffmpeg = new FfmpegClient();
  const onAbort = () => ffmpeg.terminate();
  signal?.addEventListener('abort', onAbort, { once: true });
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;overflow:hidden;pointer-events:none';
  const canvas = document.createElement('canvas');
  const mediaRoot = document.createElement('div');
  host.append(canvas, mediaRoot);
  document.body.append(host);
  const urls: string[] = [];
  let player: TimelinePlayer | null = null;
  try {
    report({ phase: 'preparing', fraction: 0, done: 0, total: frames });
    await ffmpeg.load('/ffmpeg');

    // Audio, decoded with Web Audio (which works without WebCodecs) and mixed in JS.
    const decoded = new Map<MediaId, Promise<AudioBuffer | null>>();
    const decode = (id: MediaId) => {
      let p = decoded.get(id);
      if (!p) {
        const item = job.media.find((m) => m.asset.id === id);
        p = item
          ? item.blob.arrayBuffer().then((buf) => new OfflineAudioContext(2, 1, settings.audioSampleRate).decodeAudioData(buf)).catch(() => null)
          : Promise.resolve(null);
        decoded.set(id, p);
      }
      return p;
    };
    const getPcm = async (id: MediaId): Promise<Pcm | null> => {
      const buffer = await decode(id);
      if (!buffer) return null;
      const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) => buffer.getChannelData(c));
      return { channels, sampleRate: buffer.sampleRate, start: 0 };
    };
    report({ phase: 'audio', fraction: 0.01, done: 0, total: frames });
    const mixed = await mixAudio({ timeline, sampleRate: settings.audioSampleRate, getPcm, signal, onProgress: (d, t) => report({ phase: 'audio', fraction: 0.01 + 0.04 * (t ? d / t : 1), done: 0, total: frames }) });
    const hasAudio = (await Promise.all([...decoded.values()])).some(Boolean);
    if (hasAudio) await ffmpeg.write('audio.wav', encodeWav(mixed.channels, settings.audioSampleRate));

    // Frames.
    const media = new Map<MediaId, PlayerMedia>();
    for (const { asset, blob } of job.media) {
      const url = URL.createObjectURL(blob);
      urls.push(url);
      media.set(asset.id, { url, kind: asset.kind, durationSec: asset.metadata.durationSec });
    }
    // WebGL2 when available, so the export matches the preview exactly.
    player = new TimelinePlayer(canvas, mediaRoot, new PlaybackClock(), () => undefined);
    player.setOutput(width, height);
    player.setRenderSize(width, height);
    player.setMedia(media);
    player.setTimeline(timeline);

    const perSegment = SEGMENT_SEC * settings.fps;
    const segments = Math.ceil(frames / perSegment);
    for (let n = 0; n < segments; n++) {
      const first = n * perSegment;
      const last = Math.min(frames, first + perSegment);
      const names: string[] = [];
      for (let i = first; i < last; i++) {
        if (signal?.aborted) throw cancelled();
        await player.renderAt(i / settings.fps);
        const name = frameFile(i - first);
        await ffmpeg.write(name, await toJpeg(canvas));
        names.push(name);
        report({ phase: 'video', fraction: 0.05 + 0.85 * ((i + 1) / frames), done: i + 1, total: frames });
      }
      await ffmpeg.exec(segmentArgs(settings, n));
      await ffmpeg.remove(names);
    }
    report({ phase: 'finalizing', fraction: 0.92, done: frames, total: frames });
    await ffmpeg.write('list.txt', concatList(segments));
    await ffmpeg.exec(finalArgs(settings, hasAudio, durationSec));
    const data = await ffmpeg.read('out.mp4');
    report({ phase: 'finalizing', fraction: 1, done: frames, total: frames });
    return { file: new Blob([data as Uint8Array<ArrayBuffer>], { type: 'video/mp4' }), hasAudio, warnings: mixed.warnings };
  } catch (error) {
    if (signal?.aborted) throw cancelled();
    throw error;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    ffmpeg.terminate();
    player?.destroy();
    host.remove();
    for (const u of urls) URL.revokeObjectURL(u);
  }
}
