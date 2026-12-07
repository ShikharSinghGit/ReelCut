import type { Easing } from '@reelai/shared-types';

const clamp01 = (p: number) => (p <= 0 ? 0 : p >= 1 ? 1 : p);

/**
 * Solves a CSS-style cubic Bézier timing curve: finds the curve parameter whose
 * x equals p (Newton steps, then bisection if Newton stalls) and returns its y.
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number, p: number): number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const xAt = (u: number) => ((ax * u + bx) * u + cx) * u;
  const dxAt = (u: number) => (3 * ax * u + 2 * bx) * u + cx;
  const yAt = (u: number) => ((ay * u + by) * u + cy) * u;

  let u = p;
  for (let i = 0; i < 8; i++) {
    const err = xAt(u) - p;
    if (Math.abs(err) < 1e-6) return yAt(u);
    const d = dxAt(u);
    if (Math.abs(d) < 1e-6) break;
    u -= err / d;
  }
  let lo = 0;
  let hi = 1;
  u = p;
  for (let i = 0; i < 40; i++) {
    const x = xAt(u);
    if (Math.abs(x - p) < 1e-6) break;
    if (x < p) lo = u;
    else hi = u;
    u = (lo + hi) / 2;
  }
  return yAt(u);
}

/**
 * A damped spring from 0 to 1 over the keyframe interval. Underdamped springs
 * overshoot and settle. The response is time-scaled so it has settled by the
 * next keyframe, and the last point is exactly 1 so values meet the keyframe.
 */
export function spring(stiffness: number, damping: number, p: number): number {
  if (p >= 1) return 1;
  if (p <= 0) return 0;
  const k = Math.max(1, stiffness);
  const omega = Math.sqrt(k);
  const zeta = Math.max(0.05, damping / (2 * omega));
  // Time for the envelope to fall to about 0.25 %.
  const settle = 6 / (zeta * omega);
  const t = p * settle;
  if (zeta < 1) {
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    return 1 - Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + ((zeta * omega) / wd) * Math.sin(wd * t));
  }
  // Critically damped or overdamped: no overshoot.
  return 1 - Math.exp(-omega * t) * (1 + omega * t);
}

/** Maps linear progress (0 to 1) through an easing curve. */
export function ease(easing: Easing, progress: number): number {
  const p = clamp01(progress);
  switch (easing.type) {
    case 'linear':
      return p;
    case 'ease-in':
      return cubicBezier(0.42, 0, 1, 1, p);
    case 'ease-out':
      return cubicBezier(0, 0, 0.58, 1, p);
    case 'ease-in-out':
      return cubicBezier(0.42, 0, 0.58, 1, p);
    case 'cubic-bezier':
      return cubicBezier(clamp01(easing.x1), easing.y1, clamp01(easing.x2), easing.y2, p);
    case 'spring':
      return spring(easing.stiffness, easing.damping, p);
    case 'hold':
      return p >= 1 ? 1 : 0;
  }
}

export const EASING_PRESETS: { id: string; label: string; easing: Easing }[] = [
  { id: 'linear', label: 'Linear', easing: { type: 'linear' } },
  { id: 'ease-in', label: 'Ease in', easing: { type: 'ease-in' } },
  { id: 'ease-out', label: 'Ease out', easing: { type: 'ease-out' } },
  { id: 'ease-in-out', label: 'Ease in-out', easing: { type: 'ease-in-out' } },
  { id: 'snappy', label: 'Snappy', easing: { type: 'cubic-bezier', x1: 0.2, y1: 0.9, x2: 0.3, y2: 1 } },
  { id: 'spring', label: 'Spring', easing: { type: 'spring', stiffness: 170, damping: 12 } },
  { id: 'hold', label: 'Hold', easing: { type: 'hold' } },
];

export function easingId(easing: Easing): string {
  const match = EASING_PRESETS.find((p) => JSON.stringify(p.easing) === JSON.stringify(easing));
  return match?.id ?? easing.type;
}
