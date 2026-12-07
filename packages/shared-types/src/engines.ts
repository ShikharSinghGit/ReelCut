import type { AudioAnalysis, VideoAnalysis } from './analysis';
import type { ExportSettings } from './export';
import type { MediaId } from './ids';
import type { MediaAsset, MediaMetadata } from './media';
import type { Project, ProjectSettings, ResolutionPreset } from './project';
import type { Clip, Timeline } from './timeline';

/**
 * Contracts between the UI and the engines. Each engine is a package with no
 * React dependency. Anything that can take more than about 50 ms runs in a
 * Web Worker, reports progress, and stops when its AbortSignal fires.
 */

export interface JobProgress {
  /** 0 to 1, or null when progress cannot be measured. */
  fraction: number | null;
  stage: string;
}

export interface JobOptions {
  signal?: AbortSignal;
  onProgress?: (progress: JobProgress) => void;
}

/** Phase 1: container-level probing. Implemented in @reelai/video-engine. */
export interface MediaProbe {
  probe(file: Blob, options?: JobOptions): Promise<MediaMetadata>;
}

/** Phase 2: implemented in @reelai/audio-engine. */
export interface AudioAnalyzer {
  analyze(media: MediaAsset, file: Blob, options?: JobOptions): Promise<AudioAnalysis>;
}

/** Phase 2: implemented in @reelai/video-engine. */
export interface VideoAnalyzer {
  analyze(media: MediaAsset, file: Blob, options?: JobOptions): Promise<VideoAnalysis>;
}

/** A stretch of source footage. Times are in the media's own seconds. */
export interface SourceRange {
  mediaId: MediaId;
  start: number;
  end: number;
}

/** A shot the planner must keep exactly, filling the timeline around it (accepted shots, or shots outside a regenerated range). */
export interface LockedShot {
  decisionId: string;
  status: DecisionStatus;
  /** Timeline placement. */
  start: number;
  end: number;
  mediaId: MediaId;
  sourceStart: number;
  sourceEnd: number;
  speed: number;
}

export interface PlannerPreferences {
  /** Multiplier on the image-quality terms (sharpness, exposure). "Favour quality" raises it. */
  qualityBias: number;
}

export const DEFAULT_PLANNER_PREFERENCES: PlannerPreferences = { qualityBias: 1 };

export interface PlannerInput {
  settings: ProjectSettings;
  music: AudioAnalysis | null;
  videos: { asset: MediaAsset; analysis: VideoAnalysis }[];
  /** Footage the user rejected. Never picked again. */
  excludedSegments: SourceRange[];
  locked: LockedShot[];
  /** Music position at timeline 0. Null lets the planner choose the best window. */
  musicStart: number | null;
  /** Fixed edit length (used when regenerating part of an edit). Null derives it from settings, music and footage. */
  durationSec: number | null;
  preferences: PlannerPreferences;
  /** Makes the plan reproducible. A different seed gives a different but equally valid plan. */
  seed: number;
}

export type DecisionStatus = 'proposed' | 'accepted';

export interface ShotCandidate {
  mediaId: MediaId;
  sourceStart: number;
  sourceEnd: number;
  speed: number;
  score: number;
  reason: string;
}

/** One shot the planner placed, with its reasons and runners-up, for the user to accept, reject or replace. */
export interface EditDecision {
  id: string;
  clipId: Clip['id'];
  start: number;
  end: number;
  mediaId: MediaId;
  sourceStart: number;
  sourceEnd: number;
  speed: number;
  score: number;
  reason: string;
  status: DecisionStatus;
  /** Best other choices for this slot, for "Replace". */
  alternatives: ShotCandidate[];
}

export interface EditPlan {
  timeline: Timeline;
  decisions: EditDecision[];
  musicStart: number;
  durationSec: number;
  /** Compromises the planner had to make, in plain language. */
  warnings: string[];
}

/** Phase 3: deterministic, rule-based planner in @reelai/ai-engine. No LLM needed. */
export interface EditPlanner {
  plan(input: PlannerInput): EditPlan;
}

export interface RenderResult {
  blob: Blob;
  durationSec: number;
  settings: ExportSettings;
  mimeType: string;
}

/**
 * Phase 5: renders a timeline to a file. Implemented twice in
 * @reelai/export-engine and the web app: a WebCodecs renderer that runs in a
 * worker, and an FFmpeg.wasm renderer for browsers without a usable encoder.
 * Both draw frames with @reelai/render-engine, so they match the preview.
 */
export interface Renderer {
  render(
    project: Project,
    resolveMedia: (id: MediaId) => Promise<Blob>,
    settings: ExportSettings,
    options?: JobOptions,
  ): Promise<RenderResult>;
}

/** What this browser and device can do. Detected once per session. */
export interface DeviceCapabilities {
  webCodecs: boolean;
  offscreenCanvas: boolean;
  opfs: boolean;
  /** Needed for multithreaded FFmpeg.wasm. */
  crossOriginIsolated: boolean;
  /** navigator.deviceMemory in GB, when the browser reports it. */
  deviceMemoryGb: number | null;
  hardwareConcurrency: number;
  /** Highest output resolution offered for export on this device. */
  maxExportResolution: ResolutionPreset;
  /** Hardware H.264 encode support, by resolution. */
  h264Encode: Partial<Record<ResolutionPreset, boolean>>;
  hevcEncode: boolean;
}
