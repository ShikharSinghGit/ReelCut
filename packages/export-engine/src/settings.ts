import {
  outputDimensions,
  RESOLUTION_PRESETS,
  type AspectRatio,
  type AudioCodecId,
  type ExportEngine,
  type ExportQuality,
  type ExportSettings,
  type FrameRate,
  type OutputContainer,
  type ResolutionPreset,
  type VideoCodecId,
} from '@reelai/shared-types';

/** What this browser can encode, measured at runtime. Nothing here is assumed from the user agent. */
export interface EncoderSupport {
  webcodecs: {
    /** VideoEncoder, VideoDecoder and OffscreenCanvas all exist. */
    available: boolean;
    /** Resolutions each codec can encode at the project's aspect ratio. */
    video: Record<VideoCodecId, ResolutionPreset[]>;
    audio: Record<AudioCodecId, boolean>;
  };
  ffmpeg: {
    /** WebAssembly is available. */
    available: boolean;
    /** Software x264 in a 32-bit heap: capped by device memory. */
    maxResolution: ResolutionPreset;
  };
}

export interface EngineChoice {
  engine: ExportEngine;
  resolutions: ResolutionPreset[];
  audioCodec: AudioCodecId;
}

/** A file format the user can pick, with the engines that can produce it here. */
export interface FormatChoice {
  id: 'mp4-h264' | 'mp4-hevc' | 'webm-vp9' | 'webm-av1';
  label: string;
  hint: string;
  videoCodec: VideoCodecId;
  container: OutputContainer;
  engines: EngineChoice[];
}

const FORMATS: Omit<FormatChoice, 'engines'>[] = [
  { id: 'mp4-h264', label: 'MP4 · H.264', hint: 'Plays everywhere. Best for Reels, TikTok and Shorts.', videoCodec: 'h264', container: 'mp4' },
  { id: 'mp4-hevc', label: 'MP4 · HEVC', hint: 'Smaller files at the same quality. Newer devices only.', videoCodec: 'hevc', container: 'mp4' },
  { id: 'webm-vp9', label: 'WebM · VP9', hint: 'Open format for the web. Not accepted by every app.', videoCodec: 'vp9', container: 'webm' },
  { id: 'webm-av1', label: 'WebM · AV1', hint: 'Smallest files. Slow to encode; newer players only.', videoCodec: 'av1', container: 'webm' },
];

/** Audio codec a container can carry, preferring the most compatible. Null if none can be encoded. */
function audioFor(container: OutputContainer, audio: Record<AudioCodecId, boolean>, needsAudio: boolean): AudioCodecId | null {
  if (container === 'webm') return audio.opus || !needsAudio ? 'opus' : null;
  if (audio.aac) return 'aac';
  // Opus in MP4 plays in current Chrome, Firefox and Safari, but not in every app.
  if (audio.opus) return 'opus';
  return needsAudio ? null : 'aac';
}

/**
 * Formats this browser can actually produce, and with which engines.
 * Unsupported formats, resolutions and engines are left out, so the UI never
 * offers an export that cannot work. FFmpeg.wasm only offers H.264 MP4.
 */
export function exportChoices(support: EncoderSupport, needsAudio: boolean): FormatChoice[] {
  const out: FormatChoice[] = [];
  for (const format of FORMATS) {
    const engines: EngineChoice[] = [];
    const wc = support.webcodecs;
    const resolutions = wc.video[format.videoCodec] ?? [];
    const audioCodec = audioFor(format.container, wc.audio, needsAudio);
    if (wc.available && resolutions.length > 0 && audioCodec) engines.push({ engine: 'webcodecs', resolutions, audioCodec });
    if (format.id === 'mp4-h264' && support.ffmpeg.available) {
      const max = RESOLUTION_PRESETS.indexOf(support.ffmpeg.maxResolution);
      engines.push({ engine: 'ffmpeg', resolutions: RESOLUTION_PRESETS.filter((_, i) => i <= max), audioCodec: 'aac' });
    }
    if (engines.length) out.push({ ...format, engines });
  }
  return out;
}

/** Bits per pixel per frame for H.264. Other codecs need less for the same quality. */
const BITS_PER_PIXEL: Record<ExportQuality, number> = { draft: 0.04, standard: 0.07, high: 0.11, max: 0.16 };
const CODEC_EFFICIENCY: Record<VideoCodecId, number> = { h264: 1, hevc: 0.65, vp9: 0.7, av1: 0.55 };
export const AUDIO_BITRATE: Record<ExportQuality, number> = { draft: 96_000, standard: 128_000, high: 192_000, max: 256_000 };

export const QUALITY_LABELS: Record<ExportQuality, { label: string; hint: string }> = {
  draft: { label: 'Draft', hint: 'Small file for a quick review' },
  standard: { label: 'Standard', hint: 'Good for social apps, which re-compress anyway' },
  high: { label: 'High', hint: 'Sharper detail and motion' },
  max: { label: 'Maximum', hint: 'Archive quality; large file' },
};

export function videoBitrate(width: number, height: number, fps: number, quality: ExportQuality, codec: VideoCodecId): number {
  const bps = width * height * fps * BITS_PER_PIXEL[quality] * CODEC_EFFICIENCY[codec];
  const clamped = Math.min(80_000_000, Math.max(500_000, bps));
  return Math.round(clamped / 100_000) * 100_000;
}

export interface SettingsInput {
  format: FormatChoice;
  engine: EngineChoice;
  resolution: ResolutionPreset;
  fps: FrameRate;
  quality: ExportQuality;
  aspect: AspectRatio;
}

export function buildSettings({ format, engine, resolution, fps, quality, aspect }: SettingsInput): ExportSettings {
  const { width, height } = outputDimensions(aspect, resolution);
  return {
    engine: engine.engine,
    container: format.container,
    videoCodec: format.videoCodec,
    audioCodec: engine.audioCodec,
    resolution,
    fps,
    quality,
    videoBitrate: videoBitrate(width, height, fps, quality, format.videoCodec),
    audioBitrate: AUDIO_BITRATE[quality],
    audioSampleRate: 48_000,
  };
}

/** Expected file size in bytes. Encoders aim at the bitrate; real files vary by about ±20 %. */
export function estimateSize(settings: ExportSettings, durationSec: number, hasAudio: boolean): number {
  const bits = (settings.videoBitrate + (hasAudio ? settings.audioBitrate : 0)) * durationSec;
  return Math.round((bits / 8) * 1.01);
}

/** The highest resolution an engine offers that does not exceed the project's own resolution. */
export function defaultResolution(engine: EngineChoice, projectResolution: ResolutionPreset): ResolutionPreset {
  const want = RESOLUTION_PRESETS.indexOf(projectResolution);
  const fitting = engine.resolutions.filter((r) => RESOLUTION_PRESETS.indexOf(r) <= want);
  return fitting.at(-1) ?? engine.resolutions[0]!;
}

export const MIME_TYPES: Record<OutputContainer, string> = { mp4: 'video/mp4', webm: 'video/webm' };

/** mediabunny codec names. */
export const MEDIABUNNY_VIDEO_CODEC: Record<VideoCodecId, 'avc' | 'hevc' | 'vp9' | 'av1'> = { h264: 'avc', hevc: 'hevc', vp9: 'vp9', av1: 'av1' };
