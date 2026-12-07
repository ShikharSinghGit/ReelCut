import {
  VIDEO_ANALYZER_VERSION,
  type MediaId,
  type SceneBoundary,
  type VideoAnalysis,
  type VideoSegment,
} from '@reelai/shared-types';
import { compareFrames, histogramDistance, measureFrame, type FrameFeatures, motionCentroid } from './frame-metrics';

/** Upper bound on decoded samples per clip. Long clips are sampled more sparsely. */
export const MAX_SAMPLES = 600;
export const MAX_SAMPLE_RATE = 4;
export const MIN_SAMPLE_RATE = 0.2;
/** Segments are about this long, so the planner has cut-sized pieces to choose from. */
export const TARGET_SEGMENT_SEC = 2;

/** Scales that map raw measurements to 0 to 1. They are fixed, so scores compare across clips. */
const MOTION_SCALE = 25; // mean absolute luma difference
const CAMERA_SCALE = 24; // px per second at 160 px
const SHARPNESS_SCALE = 200; // Laplacian variance

export function planSampleRate(durationSec: number, maxRate = MAX_SAMPLE_RATE): number {
  return Math.min(maxRate, Math.max(MIN_SAMPLE_RATE, MAX_SAMPLES / Math.max(durationSec, 1e-3)));
}

/** Sample times centred in equal slots, so the first and last frames (often black or blurred) are avoided. */
export function planSampleTimes(durationSec: number, rate: number): number[] {
  const count = Math.max(1, Math.floor(durationSec * rate));
  return Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * durationSec);
}

interface Sample {
  time: number;
  brightness: number;
  sharpness: number;
  subject: { x: number; y: number } | null;
  /** Compared with the previous sample. Null for the first sample and across cuts. */
  motion: number | null;
  camera: number | null;
  histDistance: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const avg = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const medianOf = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(mid)]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/**
 * Consumes sampled frames in time order and keeps only small per-sample
 * metrics, plus the previous frame. Memory stays constant however long the clip.
 */
export class FrameSequenceAnalyzer {
  private readonly samples: Sample[] = [];
  private previous: { time: number; features: FrameFeatures } | null = null;

  constructor(
    private readonly mediaId: MediaId,
    private readonly decoder: VideoAnalysis['decoder'],
  ) {}

  push(time: number, rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): void {
    const features = measureFrame(rgba, width, height);
    let motion: number | null = null;
    let camera: number | null = null;
    let histDistance = 0;
    // A moving subject marks the centre of interest better than texture: a person
    // walking past a striped wall is the subject, the stripes are not.
    let subject = features.subject;
    if (this.previous) {
      histDistance = histogramDistance(this.previous.features.histogram, features.histogram);
      const cmp = compareFrames(this.previous.features, features);
      subject = motionCentroid(this.previous.features, features, cmp.dx, cmp.dy) ?? features.subject;
      const dt = Math.max(1e-3, time - this.previous.time);
      motion = clamp01(cmp.residual / MOTION_SCALE);
      camera = clamp01(Math.hypot(cmp.dx, cmp.dy) / dt / CAMERA_SCALE);
    }
    this.samples.push({
      time,
      brightness: features.brightness,
      sharpness: clamp01(1 - Math.exp(-features.laplacianVariance / SHARPNESS_SCALE)),
      subject,
      motion,
      camera,
      histDistance,
    });
    this.previous = { time, features };
  }

  get sampleCount(): number {
    return this.samples.length;
  }

  /**
   * Scene cuts are histogram jumps well above the clip's typical
   * sample-to-sample change: at least 0.3, and at least the median plus six
   * MADs. The typical change is measured on the lower 80% of differences, so
   * cuts cannot raise their own threshold. Without this, a short clip with one
   * cut and three samples would mask the cut. Gradual fades are not reported.
   */
  private detectScenes(): SceneBoundary[] {
    const distances = this.samples.slice(1).map((s) => s.histDistance);
    const sorted = [...distances].sort((a, b) => a - b);
    // An empty baseline (a single difference) leaves only the absolute threshold.
    const baseline = sorted.slice(0, sorted.length - Math.max(1, Math.ceil(sorted.length * 0.2)));
    const med = medianOf(baseline);
    const mad = medianOf(baseline.map((d) => Math.abs(d - med)));
    const threshold = Math.max(0.3, med + 6 * mad);
    const scenes: SceneBoundary[] = [];
    for (let i = 1; i < this.samples.length; i++) {
      const d = this.samples[i]!.histDistance;
      const isPeak = d >= (this.samples[i - 1]?.histDistance ?? 0) && d >= (this.samples[i + 1]?.histDistance ?? 0);
      if (d > threshold && isPeak) {
        scenes.push({
          // Rounded like segment bounds, so a segment that starts at a cut has exactly the cut's time.
          time: Math.round(((this.samples[i - 1]!.time + this.samples[i]!.time) / 2) * 1000) / 1000,
          confidence: Math.round(clamp01(0.5 + (d - threshold) / (2 * threshold)) * 100) / 100,
        });
        // Motion across a cut is the cut itself, not movement.
        this.samples[i]!.motion = null;
        this.samples[i]!.camera = null;
      }
    }
    return scenes;
  }

  finish(durationSec: number, sampleRate: number): VideoAnalysis {
    const scenes = this.detectScenes();
    const bounds = [0, ...scenes.map((s) => s.time), durationSec];
    const segments: VideoSegment[] = [];
    for (let s = 0; s < bounds.length - 1; s++) {
      const start = bounds[s]!;
      const end = bounds[s + 1]!;
      const pieces = Math.max(1, Math.round((end - start) / TARGET_SEGMENT_SEC));
      for (let p = 0; p < pieces; p++) {
        const segStart = start + ((end - start) * p) / pieces;
        const segEnd = start + ((end - start) * (p + 1)) / pieces;
        segments.push(this.summarize(segStart, segEnd));
      }
    }
    return {
      mediaId: this.mediaId,
      analyzerVersion: VIDEO_ANALYZER_VERSION,
      sampleRate,
      durationSec,
      decoder: this.decoder,
      scenes,
      segments,
    };
  }

  private summarize(start: number, end: number): VideoSegment {
    let inside = this.samples.filter((s) => s.time >= start && s.time < end);
    if (inside.length === 0 && this.samples.length) {
      const mid = (start + end) / 2;
      inside = [this.samples.reduce((a, b) => (Math.abs(b.time - mid) < Math.abs(a.time - mid) ? b : a))];
    }
    const motions = inside.flatMap((s) => (s.motion === null ? [] : [s.motion]));
    const cameras = inside.flatMap((s) => (s.camera === null ? [] : [s.camera]));
    const subjects = inside.flatMap((s) => (s.subject ? [s.subject] : []));
    const round = (v: number) => Math.round(v * 1000) / 1000;
    return {
      start: round(start),
      end: round(end),
      motion: round(avg(motions)),
      cameraMotion: round(avg(cameras)),
      sharpness: round(avg(inside.map((s) => s.sharpness))),
      brightness: round(avg(inside.map((s) => s.brightness))),
      subject: subjects.length ? { x: round(avg(subjects.map((s) => s.x))), y: round(avg(subjects.map((s) => s.y))) } : null,
      hasFace: null,
      sceneLabel: null,
    };
  }
}
