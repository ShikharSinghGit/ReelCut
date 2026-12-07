import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  VideoSampleSink,
  WebMOutputFormat,
  type InputAudioTrack,
  type InputVideoTrack,
  type StreamTargetChunk,
  type VideoSample,
} from 'mediabunny';
import { createCompositor, describeFrame, ensureFonts, frameSources, type FrameContext, type FrameSource } from '@reelai/render-engine';
import { AppError, type ExportSettings, type MediaId, type Timeline } from '@reelai/shared-types';
import { mixAudio, type Pcm } from './audio-mix';
import { planSources } from './frame-plan';
import { MEDIABUNNY_VIDEO_CODEC, MIME_TYPES } from './settings';

export interface ExportMedia {
  blob: Blob;
  name: string;
  durationSec: number;
}

export type ExportPhase = 'preparing' | 'audio' | 'video' | 'finalizing';

export interface ExportProgress {
  phase: ExportPhase;
  /** 0 to 1 over the whole job. */
  fraction: number;
  framesDone: number;
  framesTotal: number;
}

export interface WebCodecsJob {
  timeline: Timeline;
  settings: ExportSettings;
  width: number;
  height: number;
  media: Map<MediaId, ExportMedia>;
  /** Where to write the file. Without one, the file is built in memory. */
  writable?: WritableStream<StreamTargetChunk>;
  signal?: AbortSignal;
  onProgress?: (p: ExportProgress) => void;
}

export interface WebCodecsResult {
  /** The file, when built in memory. */
  buffer: ArrayBuffer | null;
  mimeType: string;
  durationSec: number;
  frames: number;
  hasAudio: boolean;
  warnings: string[];
}

const cancelled = () => new AppError('cancelled', 'Export cancelled.');

/** Turns a decoded sample into something the compositor can draw, applying the file's rotation. */
function toSource(sample: VideoSample): { source: FrameSource; release: () => void } {
  if (sample.rotation === 0) {
    const frame = sample.toVideoFrame();
    return { source: frame, release: () => frame.close() };
  }
  const canvas = new OffscreenCanvas(sample.displayWidth, sample.displayHeight);
  sample.drawWithFit(canvas.getContext('2d')!, { fit: 'fill' });
  return { source: canvas, release: () => undefined };
}

/**
 * Renders a timeline with WebCodecs. Runs in a worker:
 * 1. audio is mixed first (it is small), so it can be interleaved with video as frames are encoded;
 * 2. each clip is decoded once, sequentially, at exactly the source times the output frames need;
 * 3. every frame is composited with render-engine (the same code as the preview) on an OffscreenCanvas;
 * 4. frames and audio are encoded and muxed by mediabunny.
 */
export async function renderWithWebCodecs(job: WebCodecsJob): Promise<WebCodecsResult> {
  const { timeline, settings, width, height, signal } = job;
  const report = job.onProgress ?? (() => undefined);
  const warnings: string[] = [];
  const fps = settings.fps;
  const inputs = new Map<MediaId, Input>();
  const openInput = (id: MediaId) => {
    let input = inputs.get(id);
    if (!input) {
      const media = job.media.get(id);
      if (!media) throw new AppError('not-found', 'A clip on the timeline is missing from storage. Re-link it on the project page.');
      input = new Input({ source: new BlobSource(media.blob), formats: ALL_FORMATS });
      inputs.set(id, input);
    }
    return input;
  };
  const ctx: FrameContext = { width, height, mediaDuration: (id) => job.media.get(id)?.durationSec ?? null };

  report({ phase: 'preparing', fraction: 0, framesDone: 0, framesTotal: 0 });
  await ensureFonts();
  const { frames, durationSec, sources } = planSources(timeline, fps, ctx);

  // Video tracks, checked for decodability before any work is done.
  const videoTracks = new Map<MediaId, InputVideoTrack>();
  for (const plan of sources.values()) {
    if (videoTracks.has(plan.mediaId)) continue;
    const track = await openInput(plan.mediaId).getPrimaryVideoTrack();
    const name = job.media.get(plan.mediaId)?.name ?? 'A clip';
    if (!track) throw new AppError('corrupt-media', `"${name}" has no video track.`);
    if (!(await track.canDecode())) throw new AppError('not-decodable', `"${name}" uses a video codec this browser cannot decode for export. Try the compatibility engine.`);
    videoTracks.set(plan.mediaId, track);
  }

  // 1. Audio.
  const audioTracks = new Map<MediaId, InputAudioTrack | null>();
  const getPcm = async (id: MediaId, from: number, to: number): Promise<Pcm | null> => {
    if (!audioTracks.has(id)) {
      const track = await openInput(id).getPrimaryAudioTrack();
      audioTracks.set(id, track && (await track.canDecode()) ? track : null);
      if (track && !audioTracks.get(id)) warnings.push(`The sound of "${job.media.get(id)?.name}" uses a codec this browser cannot decode, so it is silent in the export.`);
    }
    const track = audioTracks.get(id);
    if (!track) return null;
    const parts: Float32Array[][] = [];
    let start = Number.NaN;
    let rate = track.sampleRate;
    for await (const sample of new AudioSampleSink(track).samples(Math.max(0, from), to)) {
      if (signal?.aborted) {
        sample.close();
        throw cancelled();
      }
      if (Number.isNaN(start)) start = sample.timestamp;
      rate = sample.sampleRate;
      const planes: Float32Array[] = [];
      for (let c = 0; c < Math.min(2, sample.numberOfChannels); c++) {
        const plane = new Float32Array(sample.allocationSize({ planeIndex: c, format: 'f32-planar' }) / 4);
        sample.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
        planes.push(plane);
      }
      parts.push(planes);
      sample.close();
    }
    if (parts.length === 0) return null;
    const channels = parts[0]!.length;
    const total = parts.reduce((a, p) => a + p[0]!.length, 0);
    const out = Array.from({ length: channels }, () => new Float32Array(total));
    let offset = 0;
    for (const p of parts) {
      for (let c = 0; c < channels; c++) out[c]!.set(p[c]!, offset);
      offset += p[0]!.length;
    }
    return { channels: out, sampleRate: rate, start };
  };
  const sampleRate = settings.audioSampleRate;
  report({ phase: 'audio', fraction: 0.01, framesDone: 0, framesTotal: frames });
  const mixed = await mixAudio({
    timeline,
    sampleRate,
    getPcm,
    signal,
    onProgress: (done, total) => report({ phase: 'audio', fraction: 0.01 + 0.09 * (total ? done / total : 1), framesDone: 0, framesTotal: frames }),
  });
  warnings.push(...mixed.warnings);
  const hasAudio = [...audioTracks.values()].some(Boolean);

  // 2. Output.
  const target = job.writable ? new StreamTarget(job.writable, { chunked: true }) : new BufferTarget();
  const format = settings.container === 'mp4' ? new Mp4OutputFormat({ fastStart: job.writable ? false : 'in-memory' }) : new WebMOutputFormat();
  const output = new Output({ format, target });
  const canvas = new OffscreenCanvas(width, height);
  const compositor = createCompositor(canvas);
  if (!compositor) throw new AppError('unknown', 'This browser cannot draw frames in a worker.');
  compositor.resize(width, height);
  const videoSource = new CanvasSource(canvas, { codec: MEDIABUNNY_VIDEO_CODEC[settings.videoCodec], bitrate: settings.videoBitrate, keyFrameInterval: 2 });
  output.addVideoTrack(videoSource, { frameRate: fps });
  const audioSource = hasAudio ? new AudioSampleSource({ codec: settings.audioCodec, bitrate: settings.audioBitrate }) : null;
  if (audioSource) output.addAudioTrack(audioSource);

  const generators = new Map<string, AsyncGenerator<VideoSample | null, void, unknown>>();
  try {
    await output.start();
    let audioWritten = 0;
    const audioChunk = sampleRate;
    const writeAudioUntil = async (t: number) => {
      if (!audioSource) return;
      const until = Math.min(mixed.channels[0].length, Math.round(t * sampleRate));
      while (audioWritten < until) {
        const n = Math.min(audioChunk, mixed.channels[0].length - audioWritten);
        const data = new Float32Array(n * 2);
        data.set(mixed.channels[0].subarray(audioWritten, audioWritten + n), 0);
        data.set(mixed.channels[1].subarray(audioWritten, audioWritten + n), n);
        const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate, timestamp: audioWritten / sampleRate });
        await audioSource.add(sample);
        sample.close();
        audioWritten += n;
      }
    };

    // 3. Frames.
    for (let i = 0; i < frames; i++) {
      if (signal?.aborted) throw cancelled();
      const t = i / fps;
      const frame = describeFrame(timeline, t, ctx);
      const drawn = new Map<string, FrameSource>();
      const releases: (() => void)[] = [];
      for (const req of frameSources(frame)) {
        let gen = generators.get(req.key);
        if (!gen) {
          const plan = sources.get(req.key)!;
          gen = new VideoSampleSink(videoTracks.get(plan.mediaId)!).samplesAtTimestamps(plan.timestamps);
          generators.set(req.key, gen);
        }
        const next = await gen.next();
        const sample = next.done ? null : next.value;
        if (!sample) continue;
        const { source, release } = toSource(sample);
        drawn.set(req.key, source);
        releases.push(release, () => sample.close());
        if (sources.get(req.key)!.lastFrame === i) {
          await gen.return(undefined);
          generators.delete(req.key);
        }
      }
      compositor.render(frame, (key) => drawn.get(key) ?? null);
      await videoSource.add(t, 1 / fps);
      for (const r of releases) r();
      await writeAudioUntil(t + 1 / fps);
      if (i % 5 === 0 || i === frames - 1) report({ phase: 'video', fraction: 0.1 + 0.85 * ((i + 1) / frames), framesDone: i + 1, framesTotal: frames });
    }
    await writeAudioUntil(durationSec + 1);
    report({ phase: 'finalizing', fraction: 0.96, framesDone: frames, framesTotal: frames });
    await output.finalize();
    report({ phase: 'finalizing', fraction: 1, framesDone: frames, framesTotal: frames });
    const buffer = target instanceof BufferTarget ? target.buffer : null;
    return { buffer, mimeType: MIME_TYPES[settings.container], durationSec, frames, hasAudio, warnings: [...new Set(warnings)] };
  } catch (error) {
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    for (const g of generators.values()) await g.return(undefined).catch(() => undefined);
    compositor.destroy();
    for (const input of inputs.values()) input.dispose?.();
  }
}
