import { describe, expect, it } from 'vitest';
import { cubicBezier, ease, removeKeyframe, scaleKeyframes, setKeyframe, setValueAt, sliceKeyframes, spring, toggleKeyframe, valueAt } from '@reelai/animation-engine';
import { constant, type AnimatableNumber } from '@reelai/shared-types';

const linear = { type: 'linear' } as const;

function ramp(): AnimatableNumber {
  // 0 at t=0, 10 at t=2, linear.
  return setKeyframe(setKeyframe(constant(0), 0, 0, linear), 2, 10, linear);
}

describe('easing', () => {
  it('every curve starts at 0 and ends at 1', () => {
    for (const e of [
      { type: 'linear' },
      { type: 'ease-in' },
      { type: 'ease-out' },
      { type: 'ease-in-out' },
      { type: 'cubic-bezier', x1: 0.2, y1: 0.9, x2: 0.3, y2: 1 },
      { type: 'spring', stiffness: 170, damping: 12 },
    ] as const) {
      expect(ease(e, 0)).toBeCloseTo(0, 5);
      expect(ease(e, 1)).toBeCloseTo(1, 5);
    }
  });

  it('cubic-bezier matches the CSS ease-in-out curve and is monotonic', () => {
    expect(cubicBezier(0.42, 0, 0.58, 1, 0.5)).toBeCloseTo(0.5, 4);
    let prev = 0;
    for (let p = 0; p <= 1; p += 0.01) {
      const y = cubicBezier(0.42, 0, 0.58, 1, p);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = y;
    }
    // Ease-in is slow at the start.
    expect(ease({ type: 'ease-in' }, 0.25)).toBeLessThan(0.25);
    expect(ease({ type: 'ease-out' }, 0.25)).toBeGreaterThan(0.25);
  });

  it('an underdamped spring overshoots, a stiff damped one does not', () => {
    const bouncy = Array.from({ length: 101 }, (_, i) => spring(170, 8, i / 100));
    expect(Math.max(...bouncy)).toBeGreaterThan(1.01);
    const damped = Array.from({ length: 101 }, (_, i) => spring(100, 40, i / 100));
    expect(Math.max(...damped)).toBeLessThanOrEqual(1 + 1e-9);
  });

  it('hold keeps the start value until the next keyframe', () => {
    expect(ease({ type: 'hold' }, 0.99)).toBe(0);
    expect(ease({ type: 'hold' }, 1)).toBe(1);
  });

  it('clamps progress outside 0 to 1', () => {
    expect(ease(linear, -1)).toBe(0);
    expect(ease(linear, 2)).toBe(1);
  });
});

describe('keyframes', () => {
  it('a constant has the same value everywhere', () => {
    expect(valueAt(constant(3), 0)).toBe(3);
    expect(valueAt(constant(3), 100)).toBe(3);
  });

  it('interpolates between keyframes with the left keyframe easing, and holds outside them', () => {
    const n = ramp();
    expect(valueAt(n, -1)).toBe(0);
    expect(valueAt(n, 1)).toBeCloseTo(5);
    expect(valueAt(n, 3)).toBe(10);
    const eased = setKeyframe(setKeyframe(constant(0), 0, 0, { type: 'ease-in' }), 2, 10);
    expect(valueAt(eased, 1)).toBeLessThan(5);
  });

  it('setKeyframe updates a keyframe at the same time instead of adding one', () => {
    const n = setKeyframe(ramp(), 2, 20);
    expect(n.keyframes).toHaveLength(2);
    expect(valueAt(n, 2)).toBe(20);
  });

  it('keeps keyframes sorted and value in step with the first keyframe', () => {
    const n = setKeyframe(setKeyframe(constant(0), 3, 30), 1, 10);
    expect(n.keyframes.map((k) => k.time)).toEqual([1, 3]);
    expect(n.value).toBe(10);
  });

  it('removing the last keyframe leaves the value it had', () => {
    const n = removeKeyframe(setKeyframe(constant(0), 1, 7), 1);
    expect(n).toEqual({ value: 7, keyframes: [] });
  });

  it('setValueAt changes the constant when not animated, and the keyframe when animated', () => {
    expect(setValueAt(constant(1), 5, 2)).toEqual(constant(2));
    const n = setValueAt(ramp(), 1, 99);
    expect(n.keyframes).toHaveLength(3);
    expect(valueAt(n, 1)).toBe(99);
  });

  it('toggleKeyframe adds one holding the current value, then removes it', () => {
    const on = toggleKeyframe(ramp(), 1);
    expect(on.keyframes).toHaveLength(3);
    expect(valueAt(on, 1)).toBeCloseTo(5);
    expect(toggleKeyframe(on, 1).keyframes).toHaveLength(2);
  });

  it('slicing keeps the visible motion and re-bases time to 0', () => {
    const n = ramp();
    const right = sliceKeyframes(n, 1, 2);
    expect(valueAt(right, 0)).toBeCloseTo(5);
    expect(valueAt(right, 0.5)).toBeCloseTo(7.5);
    expect(valueAt(right, 1)).toBeCloseTo(10);
    const left = sliceKeyframes(n, 0, 1);
    expect(valueAt(left, 0.5)).toBeCloseTo(2.5);
    expect(valueAt(left, 1)).toBeCloseTo(5);
  });

  it('slicing with a negative start (clip extended earlier) shifts keyframes later', () => {
    const n = sliceKeyframes(ramp(), -1, 2);
    expect(valueAt(n, 0)).toBe(0);
    expect(valueAt(n, 1)).toBe(0);
    expect(valueAt(n, 2)).toBeCloseTo(5);
    expect(valueAt(n, 3)).toBeCloseTo(10);
  });

  it('a slice where the value is flat collapses to a constant', () => {
    const n = setKeyframe(setKeyframe(constant(0), 0, 4, { type: 'hold' }), 5, 9);
    expect(sliceKeyframes(n, 1, 3)).toEqual({ value: 4, keyframes: [] });
  });

  it('scaleKeyframes stretches time', () => {
    const n = scaleKeyframes(ramp(), 2);
    expect(valueAt(n, 2)).toBeCloseTo(5);
    expect(valueAt(n, 4)).toBe(10);
  });
});
