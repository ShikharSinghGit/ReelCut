import type { MediaId } from './ids';

/**
 * Analysis models produced by the audio engine and video engine (Phase 2)
 * and read by the editing planner (Phase 3). Times are in seconds.
 *
 * Terms are kept separate on purpose:
 *  - BPM is tempo: beats per minute of the rhythmic pulse.
 *  - Pitch / chroma describe which notes sound, not how fast or loud.
 *  - Bass is spectral energy in the low band (about 20-250 Hz), not tempo.
 */

/** A feature sampled at a fixed hop. values[i] is at time i * hopSec. */
export interface FeatureCurve {
  hopSec: number;
  values: Float32Array | number[];
}

export interface Beat {
  time: number;
  /** 0 to 1, from onset strength at this beat. */
  strength: number;
  /** Position in the bar, 1-based, when the meter could be estimated. */
  barPosition: number | null;
  isStrong: boolean;
}

/**
 * Section labels come from measured energy and its trend, not from song-form
 * guesses: 'high' is sustained high energy, 'main' is moderate energy. Verse and
 * chorus cannot be told apart reliably from energy alone, so they are not used.
 */
export type AudioSectionKind = 'intro' | 'build-up' | 'drop' | 'high' | 'main' | 'quiet' | 'outro';

export interface AudioSection {
  start: number;
  end: number;
  kind: AudioSectionKind;
  /** Mean RMS energy, normalised 0 to 1 across the track. */
  energy: number;
}

export interface AudioEvent {
  time: number;
  kind: 'bass-peak' | 'bass-drop' | 'energy-peak' | 'onset';
  strength: number;
}

/** Bump when the analysis algorithm changes, so stored results are recomputed. */
export const AUDIO_ANALYZER_VERSION = 1;
/** 2: the subject follows motion (after camera movement is removed) before falling back to saliency. */
export const VIDEO_ANALYZER_VERSION = 2;

export interface AudioAnalysis {
  mediaId: MediaId;
  analyzerVersion: number;
  durationSec: number;
  sampleRate: number;
  bpm: number | null;
  /** 0 to 1. Low confidence means the tempo estimate should not drive cuts on its own. */
  bpmConfidence: number;
  beats: Beat[];
  events: AudioEvent[];
  sections: AudioSection[];
  /**
   * rms is raw (0 to 1 for full-scale PCM). The band and onset curves are normalised
   * to 0 to 1 by the track's 99th percentile. Centroid and rolloff are in Hz.
   */
  curves: {
    rms: FeatureCurve;
    lowBand: FeatureCurve;
    midBand: FeatureCurve;
    highBand: FeatureCurve;
    spectralCentroid: FeatureCurve;
    spectralRolloff: FeatureCurve;
    onsetStrength: FeatureCurve;
  };
  /** 12-bin pitch class profile averaged over each section. */
  sectionChroma: number[][];
  /** Min/max peaks for waveform drawing at a fixed resolution. */
  waveform: { peaksPerSecond: number; min: Float32Array | number[]; max: Float32Array | number[] };
}

export interface SceneBoundary {
  time: number;
  /** 0 to 1, how sure the detector is that this is a cut. */
  confidence: number;
}

/** Segment metrics are 0 to 1 and use absolute scales, so clips from different files compare fairly. */
export interface VideoSegment {
  start: number;
  end: number;
  /** Subject motion: frame change left after camera movement is compensated. */
  motion: number;
  /** Global movement of the whole frame (pans, tilts, shake). */
  cameraMotion: number;
  sharpness: number;
  brightness: number;
  /** Centre of visual interest, normalised 0 to 1. */
  subject: { x: number; y: number } | null;
  hasFace: boolean | null;
  sceneLabel: string | null;
}

export interface VideoAnalysis {
  mediaId: MediaId;
  analyzerVersion: number;
  /** Frames actually decoded per second of source during analysis. */
  sampleRate: number;
  durationSec: number;
  /** 'webcodecs' decodes exact frames in a worker. 'element' seeks a <video> element, a fallback with coarser timing. */
  decoder: 'webcodecs' | 'element';
  scenes: SceneBoundary[];
  segments: VideoSegment[];
}
