import type { ExportId, ProjectId } from './ids';
import type { FrameRate, ResolutionPreset } from './project';

export type VideoCodecId = 'h264' | 'hevc' | 'vp9' | 'av1';
export type AudioCodecId = 'aac' | 'opus';
export type OutputContainer = 'mp4' | 'webm';

/**
 * How the video is encoded. `webcodecs`: the browser's encoder (usually
 * hardware), driven from a worker. `ffmpeg`: FFmpeg.wasm (software x264),
 * for browsers without a usable encoder.
 */
export type ExportEngine = 'webcodecs' | 'ffmpeg';

export const EXPORT_QUALITIES = ['draft', 'standard', 'high', 'max'] as const;
export type ExportQuality = (typeof EXPORT_QUALITIES)[number];

export interface ExportSettings {
  engine: ExportEngine;
  container: OutputContainer;
  videoCodec: VideoCodecId;
  audioCodec: AudioCodecId;
  resolution: ResolutionPreset;
  fps: FrameRate;
  quality: ExportQuality;
  /** Bits per second, derived from resolution, frame rate, quality and codec. */
  videoBitrate: number;
  audioBitrate: number;
  audioSampleRate: 44100 | 48000;
}

export interface VerificationCheck {
  label: string;
  ok: boolean;
  detail: string;
}

/** What was checked about a finished export, by reading it back. */
export interface ExportVerification {
  ok: boolean;
  checks: VerificationCheck[];
  /** Read from the output file's container. */
  probed: {
    durationSec: number;
    width: number;
    height: number;
    videoCodec: string | null;
    audioCodec: string | null;
  } | null;
}

export interface ExportRecord {
  id: ExportId;
  projectId: ProjectId;
  projectName: string;
  createdAt: number;
  settings: ExportSettings;
  sizeBytes: number;
  durationSec: number;
  /** Key of the rendered file in the blob store. Null if the user chose not to keep a copy. */
  blobKey: string | null;
  fileName: string;
  mimeType: string;
  /** Wall-clock seconds the render took. */
  renderSec: number;
  verification: ExportVerification | null;
}
