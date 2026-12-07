/**
 * Per-frame image measurements on small RGBA frames (longest edge about 160 px).
 * Everything here is pure and allocation-light, so it runs identically in
 * workers, on the main thread and in Node tests.
 */

export const ANALYSIS_MAX_DIMENSION = 160;

export interface FrameFeatures {
  width: number;
  height: number;
  luma: Float32Array;
  /** 0 to 1 */
  brightness: number;
  /** Fraction of pixels crushed to black or blown to white. */
  clipped: number;
  /** Variance of the 4-neighbour Laplacian of luma. Higher means more fine detail. */
  laplacianVariance: number;
  /** 72-bin HSV histogram (8 hue × 3 saturation × 3 value) summing to 1. Low-saturation pixels share hue bin 0. */
  histogram: Float32Array;
  /** Centroid of the saliency map, 0 to 1, or null for a flat frame. */
  subject: { x: number; y: number } | null;
}

export interface FrameComparison {
  /** Mean absolute luma difference (0 to 255) after the best global shift is applied. */
  residual: number;
  /** Global shift, in pixels at analysis resolution. */
  dx: number;
  dy: number;
}

const HUE_BINS = 8;
const SAT_BINS = 3;
const VAL_BINS = 3;
export const HISTOGRAM_BINS = HUE_BINS * SAT_BINS * VAL_BINS;

/** Box blur radius r via an integral image. O(w·h), independent of r. */
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x]!;
      integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1]! + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w, x + r + 1);
      const sum = integral[y1 * (w + 1) + x1]! - integral[y0 * (w + 1) + x1]! - integral[y1 * (w + 1) + x0]! + integral[y0 * (w + 1) + x0]!;
      out[y * w + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

export function measureFrame(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): FrameFeatures {
  const n = width * height;
  const luma = new Float32Array(n);
  const saturation = new Float32Array(n);
  const histogram = new Float32Array(HISTOGRAM_BINS);
  let sum = 0;
  let clipped = 0;
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4]!;
    const g = rgba[i * 4 + 1]!;
    const b = rgba[i * 4 + 2]!;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[i] = y;
    sum += y;
    if (y < 8 || y > 247) clipped += 1;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const v = max / 255;
    const s = max === 0 ? 0 : (max - min) / max;
    saturation[i] = s;
    let hue = 0;
    if (max !== min) {
      const d = max - min;
      hue = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    }
    const sBin = Math.min(SAT_BINS - 1, Math.floor(s * SAT_BINS));
    const hBin = sBin === 0 ? 0 : Math.min(HUE_BINS - 1, Math.floor((hue / 6) * HUE_BINS));
    const vBin = Math.min(VAL_BINS - 1, Math.floor(v * VAL_BINS));
    histogram[(hBin * SAT_BINS + sBin) * VAL_BINS + vBin]! += 1 / n;
  }

  let lapSum = 0;
  let lapSq = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const lap = luma[i - 1]! + luma[i + 1]! + luma[i - width]! + luma[i + width]! - 4 * luma[i]!;
      lapSum += lap;
      lapSq += lap * lap;
      count += 1;
    }
  }
  const lapMean = count ? lapSum / count : 0;

  // Saliency: centre-surround luma contrast plus saturation, which picks out lit or colourful subjects on plainer backgrounds.
  const surround = boxBlur(luma, width, height, Math.max(2, Math.round(Math.max(width, height) / 20)));
  let wx = 0;
  let wy = 0;
  let wsum = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const s = Math.abs(luma[i]! - surround[i]!) + 40 * saturation[i]!;
      const w = s * s;
      wx += w * (x + 0.5);
      wy += w * (y + 0.5);
      wsum += w;
    }
  }

  return {
    width,
    height,
    luma,
    brightness: n ? sum / n / 255 : 0,
    clipped: n ? clipped / n : 0,
    laplacianVariance: count ? lapSq / count - lapMean * lapMean : 0,
    histogram,
    subject: wsum > 1e-6 * n ? { x: wx / wsum / width, y: wy / wsum / height } : null,
  };
}

/** Chi-square histogram distance, halved so it lies between 0 (identical) and 1 (disjoint). */
export function histogramDistance(a: Float32Array, b: Float32Array): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    const s = a[i]! + b[i]!;
    if (s > 0) d += (a[i]! - b[i]!) ** 2 / s;
  }
  return d / 2;
}

function shiftedDiff(a: Float32Array, b: Float32Array, w: number, h: number, dx: number, dy: number, stride: number): number {
  let sum = 0;
  let count = 0;
  for (let y = Math.max(0, -dy); y < Math.min(h, h - dy); y += stride) {
    for (let x = Math.max(0, -dx); x < Math.min(w, w - dx); x += stride) {
      sum += Math.abs(b[(y + dy) * w + x + dx]! - a[y * w + x]!);
      count += 1;
    }
  }
  return count ? sum / count : Infinity;
}

function downsample(luma: Float32Array, w: number, h: number): { data: Float32Array; w: number; h: number } {
  const hw = Math.floor(w / 2);
  const hh = Math.floor(h / 2);
  const data = new Float32Array(hw * hh);
  for (let y = 0; y < hh; y++) {
    for (let x = 0; x < hw; x++) {
      const i = 2 * y * w + 2 * x;
      data[y * hw + x] = (luma[i]! + luma[i + 1]! + luma[i + w]! + luma[i + w + 1]!) / 4;
    }
  }
  return { data, w: hw, h: hh };
}

const GRID_COLS = 4;
const GRID_ROWS = 3;
/** Luma standard deviation below which a block is too flat to show movement. */
const TEXTURE_MIN_STD = 4;

/** Per-block mean absolute difference for one shift, on the half-resolution frames. */
function blockCosts(a: Float32Array, b: Float32Array, w: number, h: number, dx: number, dy: number, out: Float64Array, counts: Float64Array): void {
  out.fill(0);
  counts.fill(0);
  for (let y = Math.max(0, -dy); y < Math.min(h, h - dy); y++) {
    const row = Math.min(GRID_ROWS - 1, Math.floor((y * GRID_ROWS) / h));
    for (let x = Math.max(0, -dx); x < Math.min(w, w - dx); x++) {
      const block = row * GRID_COLS + Math.min(GRID_COLS - 1, Math.floor((x * GRID_COLS) / w));
      out[block]! += Math.abs(b[(y + dy) * w + x + dx]! - a[y * w + x]!);
      counts[block]! += 1;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = counts[i]! ? out[i]! / counts[i]! : Infinity;
}

/**
 * Separates camera movement from subject movement. The frame is split into a
 * 4×3 grid. Each textured block votes for the shifts that align it clearly
 * better than no shift (coarse search on half-resolution frames, up to ±10 px).
 * A shift counts as camera movement only when at least half of all blocks
 * vote for it. So a subject crossing a flat sky, a wall or a striped backdrop
 * does not read as a pan. The shift is then
 * refined to the pixel, and what still differs is the subject motion.
 *
 * dx and dy give how far the image content moved from prev to cur. A camera
 * panning right moves the content left (negative dx).
 */
export function compareFrames(prev: FrameFeatures, cur: FrameFeatures, searchRadius = 10): FrameComparison {
  const { width: w, height: h } = cur;
  if (prev.width !== w || prev.height !== h) return { residual: 255, dx: 0, dy: 0 };
  const a = downsample(prev.luma, w, h);
  const b = downsample(cur.luma, w, h);
  const blocks = GRID_COLS * GRID_ROWS;

  // Texture per block in the previous frame.
  const sum = new Float64Array(blocks);
  const sq = new Float64Array(blocks);
  const n = new Float64Array(blocks);
  for (let y = 0; y < a.h; y++) {
    const row = Math.min(GRID_ROWS - 1, Math.floor((y * GRID_ROWS) / a.h));
    for (let x = 0; x < a.w; x++) {
      const block = row * GRID_COLS + Math.min(GRID_COLS - 1, Math.floor((x * GRID_COLS) / a.w));
      const v = a.data[y * a.w + x]!;
      sum[block]! += v;
      sq[block]! += v * v;
      n[block]! += 1;
    }
  }
  const textured = Array.from({ length: blocks }, (_, i) => n[i]! > 0 && Math.sqrt(Math.max(0, sq[i]! / n[i]! - (sum[i]! / n[i]!) ** 2)) >= TEXTURE_MIN_STD);

  const coarse = Math.ceil(searchRadius / 2);
  const shifts: { dx: number; dy: number; costs: Float64Array }[] = [];
  const counts = new Float64Array(blocks);
  for (let dy = -coarse; dy <= coarse; dy++) {
    for (let dx = -coarse; dx <= coarse; dx++) {
      const costs = new Float64Array(blocks);
      blockCosts(a.data, b.data, a.w, a.h, dx, dy, costs, counts);
      shifts.push({ dx, dy, costs });
    }
  }
  // A block votes for a shift when the shift aligns it nearly as well as the block's own best
  // shift, and clearly better than no shift. The second test matters for repeating textures
  // (stripes, tiles, fences): there, many shifts align equally well, and without it a moving
  // subject could drag the whole frame's vote along.
  const zero = shifts.find((s) => s.dx === 0 && s.dy === 0)!;
  const bestPerBlock = Array.from({ length: blocks }, (_, i) => Math.min(...shifts.map((s) => s.costs[i]!)));
  let chosen = { dx: 0, dy: 0, support: 0, cost: Infinity };
  for (const shift of shifts) {
    if (shift === zero) continue;
    let support = 0;
    let cost = 0;
    for (let i = 0; i < blocks; i++) {
      if (!textured[i]) continue;
      const c = shift.costs[i]!;
      cost += c;
      if (c <= bestPerBlock[i]! * 1.15 + 0.5 && c + 1 < zero.costs[i]! * 0.7) support += 1;
    }
    const better =
      support > chosen.support ||
      (support === chosen.support && (cost < chosen.cost - 1e-9 || (cost <= chosen.cost + 1e-9 && Math.hypot(shift.dx, shift.dy) < Math.hypot(chosen.dx, chosen.dy))));
    if (better) chosen = { dx: shift.dx, dy: shift.dy, support, cost };
  }
  const isCameraMove = chosen.support >= blocks / 2;
  const cx = isCameraMove ? chosen.dx * 2 : 0;
  const cy = isCameraMove ? chosen.dy * 2 : 0;

  let fine = { dx: cx, dy: cy, cost: shiftedDiff(prev.luma, cur.luma, w, h, cx, cy, 1) };
  if (isCameraMove) {
    for (let dy = cy - 1; dy <= cy + 1; dy++) {
      for (let dx = cx - 1; dx <= cx + 1; dx++) {
        const cost = shiftedDiff(prev.luma, cur.luma, w, h, dx, dy, 1);
        if (cost < fine.cost - 0.05) fine = { dx, dy, cost };
      }
    }
  }
  return { residual: fine.cost, dx: fine.dx, dy: fine.dy };
}

/** Analysis frame size: aspect ratio kept, longest edge ANALYSIS_MAX_DIMENSION, both sides even. */
export function analysisSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, ANALYSIS_MAX_DIMENSION / Math.max(width, height));
  const even = (v: number) => Math.max(2, Math.round((v * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/**
 * Centre of what moved between two frames once the camera shift (dx, dy) is
 * removed: the pixels whose luma still changed by more than `threshold`.
 * Returns null when too little moved (a still shot) or too much (a cut or a
 * shake the shift did not capture), where it would not mark a subject.
 */
export function motionCentroid(prev: FrameFeatures, cur: FrameFeatures, dx: number, dy: number, threshold = 24): { x: number; y: number } | null {
  const { width: w, height: h } = cur;
  if (prev.width !== w || prev.height !== h) return null;
  const sx = Math.round(dx);
  const sy = Math.round(dy);
  let wx = 0;
  let wy = 0;
  let wsum = 0;
  let moved = 0;
  let total = 0;
  for (let y = 0; y < h; y++) {
    const py = y - sy;
    if (py < 0 || py >= h) continue;
    for (let x = 0; x < w; x++) {
      const px = x - sx;
      if (px < 0 || px >= w) continue;
      total += 1;
      const d = Math.abs(cur.luma[y * w + x]! - prev.luma[py * w + px]!);
      if (d <= threshold) continue;
      moved += 1;
      wx += d * (x + 0.5);
      wy += d * (y + 0.5);
      wsum += d;
    }
  }
  const share = total ? moved / total : 0;
  if (share < 0.002 || share > 0.5 || wsum === 0) return null;
  return { x: wx / wsum / w, y: wy / wsum / h };
}
