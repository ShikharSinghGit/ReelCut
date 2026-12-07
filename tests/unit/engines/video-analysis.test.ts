import { describe, expect, it } from 'vitest';
import type { MediaId } from '@reelai/shared-types';
import {
  analysisSize,
  compareFrames,
  elementSampleRate,
  FrameSequenceAnalyzer,
  MAX_SAMPLES,
  measureFrame,
  planSampleRate,
  planSampleTimes,
} from '@reelai/video-engine';
import { blur, checkerboard, fillRect, landscape, solid, type Frame, type Rgb } from '../../fixtures/frames';

const W = 160;
const H = 90;
const id = 'clip-1' as MediaId;
const SUNSET: [Rgb, Rgb] = [[40, 20, 80], [250, 150, 60]];
const FOREST: [Rgb, Rgb] = [[10, 60, 20], [120, 200, 90]];

function analyse(frames: Frame[], fps: number) {
  const analyzer = new FrameSequenceAnalyzer(id, 'webcodecs');
  frames.forEach((f, i) => analyzer.push((i + 0.5) / fps, f.data, f.width, f.height));
  return analyzer.finish(frames.length / fps, fps);
}

describe('frame measurements', () => {
  it('rates sharp detail above the same image blurred, and flat frames near zero', () => {
    const sharp = checkerboard(W, H, 4);
    const sharpVar = measureFrame(sharp.data, W, H).laplacianVariance;
    const softVar = measureFrame(blur(sharp, 3).data, W, H).laplacianVariance;
    expect(sharpVar).toBeGreaterThan(10 * softVar);
    expect(measureFrame(solid(W, H, [120, 120, 120]).data, W, H).laplacianVariance).toBeCloseTo(0, 5);
  });

  it('measures brightness and clipping', () => {
    expect(measureFrame(solid(W, H, [255, 255, 255]).data, W, H)).toMatchObject({ brightness: 1, clipped: 1 });
    expect(measureFrame(solid(W, H, [0, 0, 0]).data, W, H).brightness).toBe(0);
    expect(measureFrame(solid(W, H, [128, 128, 128]).data, W, H).brightness).toBeCloseTo(0.5, 1);
  });

  it('locates a bright, colourful subject', () => {
    const frame = fillRect(solid(W, H, [20, 20, 30]), 115, 30, 25, 25, [255, 60, 40]);
    const { subject } = measureFrame(frame.data, W, H);
    expect(subject!.x).toBeGreaterThan(0.65);
    expect(Math.abs(subject!.y - 0.47)).toBeLessThan(0.1);
  });

  it('separates a camera pan from subject motion', () => {
    const a = measureFrame(landscape(W, H, 0, 0, SUNSET).data, W, H);
    const b = measureFrame(landscape(W, H, 6, -2, SUNSET).data, W, H);
    const pan = compareFrames(a, b);
    // The view moved right 6 and up 2, so the content moved left 6 and down 2.
    expect([pan.dx, pan.dy]).toEqual([-6, 2]);
    expect(pan.residual).toBeLessThan(2);

    const still = solid(W, H, [30, 30, 40]);
    const ball1 = measureFrame(fillRect(still, 20, 30, 20, 20, [250, 250, 250]).data, W, H);
    const ball2 = measureFrame(fillRect(still, 70, 30, 20, 20, [250, 250, 250]).data, W, H);
    const moving = compareFrames(ball1, ball2);
    expect([moving.dx, moving.dy]).toEqual([0, 0]);
    expect(moving.residual).toBeGreaterThan(10);
  });
});

describe('FrameSequenceAnalyzer', () => {
  it('finds one cut between two different scenes and covers the clip with segments', () => {
    const frames = [
      ...Array.from({ length: 12 }, (_, i) => landscape(W, H, i * 2, 0, SUNSET)),
      ...Array.from({ length: 12 }, (_, i) => landscape(W, H, i * 2, 40, FOREST)),
    ];
    const a = analyse(frames, 4);
    expect(a.scenes).toHaveLength(1);
    expect(a.scenes[0]!.time).toBeCloseTo(3, 1);
    expect(a.durationSec).toBe(6);
    expect(a.segments[0]!.start).toBe(0);
    expect(a.segments.at(-1)!.end).toBe(6);
    for (let i = 1; i < a.segments.length; i++) expect(a.segments[i]!.start).toBe(a.segments[i - 1]!.end);
    // No segment straddles the cut, even when the cut time is not a round number.
    expect(a.segments.some((s) => s.start === a.scenes[0]!.time)).toBe(true);
    const odd = analyse(frames, 3.7);
    expect(odd.segments.some((s) => s.start === odd.scenes[0]!.time)).toBe(true);
  });

  it('finds a cut even with very few samples, where the cut dominates the statistics', () => {
    const a = (i: number) => landscape(W, H, i * 3, 0, SUNSET);
    const b = (i: number) => landscape(W, H, i * 3, 40, FOREST);
    expect(analyse([a(0), a(1), b(2)], 0.75).scenes).toHaveLength(1);
    expect(analyse([a(0), b(1)], 0.5).scenes).toHaveLength(1);
    expect(analyse([a(0), a(1), a(2), b(3)], 1).scenes).toHaveLength(1);
  });

  it('does not report a cut for a continuous pan, and scores it as camera motion', () => {
    const frames = Array.from({ length: 20 }, (_, i) => landscape(W, H, i * 4, 0, SUNSET));
    const a = analyse(frames, 4);
    expect(a.scenes).toEqual([]);
    const seg = a.segments[1]!;
    expect(seg.cameraMotion).toBeGreaterThan(0.5);
    expect(seg.motion).toBeLessThan(0.1);
  });

  it('scores a moving subject on a locked-off shot as subject motion', () => {
    const bg = solid(W, H, [30, 30, 40]);
    const frames = Array.from({ length: 16 }, (_, i) => fillRect(bg, 5 + i * 9, 30, 20, 20, [240, 240, 240]));
    const seg = analyse(frames, 4).segments[0]!;
    expect(seg.cameraMotion).toBeLessThan(0.05);
    expect(seg.motion).toBeGreaterThan(0.1);
  });

  it('is not fooled by a static repeating backdrop when only the subject moves', () => {
    // Vertical stripes every 4 px: any shift by a multiple of 4 re-aligns them perfectly.
    const stripes = (squareX: number) => {
      const f = solid(W, H, [30, 60, 140]);
      for (let x = 0; x < W; x += 4) for (const [dx, c] of [[0, [34, 211, 238]], [1, [34, 211, 238]]] as const) Object.assign(f, fillRect(f, x + dx, 0, 1, H, c as unknown as Rgb));
      return fillRect(f, squareX, 35, 16, 16, [255, 255, 255]);
    };
    const seg = analyse(Array.from({ length: 12 }, (_, i) => stripes(4 + i * 8)), 4).segments[0]!;
    expect(seg.cameraMotion).toBeLessThan(0.05);
    expect(seg.motion).toBeGreaterThan(0.05);
  });

  it('gives a sharp clip a higher sharpness score than a blurred one', () => {
    const sharp = analyse(Array.from({ length: 8 }, () => checkerboard(W, H, 3)), 4).segments[0]!;
    const soft = analyse(Array.from({ length: 8 }, () => blur(checkerboard(W, H, 3), 4)), 4).segments[0]!;
    expect(sharp.sharpness).toBeGreaterThan(0.9);
    expect(soft.sharpness).toBeLessThan(sharp.sharpness - 0.3);
  });
});

describe('sampling plan', () => {
  it('samples short clips densely and long clips within the budget', () => {
    expect(planSampleRate(10)).toBe(4);
    for (const minutes of [1, 5, 30, 50]) {
      const seconds = minutes * 60;
      expect(planSampleTimes(seconds, planSampleRate(seconds)).length).toBeLessThanOrEqual(MAX_SAMPLES);
    }
    const times = planSampleTimes(10, 4);
    expect(times).toHaveLength(40);
    expect(times[0]).toBeGreaterThan(0);
    expect(times.at(-1)).toBeLessThan(10);
  });

  it('gives short clips enough samples in compatibility mode, and keeps long clips at 1 fps', () => {
    expect(planSampleTimes(4, elementSampleRate(4)).length).toBeGreaterThanOrEqual(11);
    expect(elementSampleRate(4)).toBeLessThanOrEqual(4);
    expect(elementSampleRate(120)).toBe(1);
    expect(planSampleTimes(1800, elementSampleRate(1800)).length).toBeLessThanOrEqual(240);
  });

  it('keeps the aspect ratio at analysis size', () => {
    expect(analysisSize(1920, 1080)).toEqual({ width: 160, height: 90 });
    expect(analysisSize(1080, 1920)).toEqual({ width: 90, height: 160 });
    expect(analysisSize(100, 100)).toEqual({ width: 100, height: 100 });
  });
});
