/** Synthetic RGBA frames for video analysis tests. */

export type Rgb = [number, number, number];

export interface Frame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export function solid(width: number, height: number, [r, g, b]: Rgb): Frame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([r, g, b, 255], i * 4);
  return { data, width, height };
}

export function fillRect(frame: Frame, x0: number, y0: number, w: number, h: number, [r, g, b]: Rgb): Frame {
  const data = new Uint8ClampedArray(frame.data);
  for (let y = Math.max(0, y0); y < Math.min(frame.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(frame.width, x0 + w); x++) data.set([r, g, b, 255], (y * frame.width + x) * 4);
  }
  return { ...frame, data };
}

export function checkerboard(width: number, height: number, cell: number): Frame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? 230 : 25;
      data.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  return { data, width, height };
}

/** Box blur, used to make a soft version of a sharp frame. */
export function blur(frame: Frame, radius: number): Frame {
  const { width, height } = frame;
  const data = new Uint8ClampedArray(frame.data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const acc = [0, 0, 0];
      let n = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = Math.min(width - 1, Math.max(0, x + dx));
          const yy = Math.min(height - 1, Math.max(0, y + dy));
          const i = (yy * width + xx) * 4;
          acc[0] += frame.data[i]!;
          acc[1] += frame.data[i + 1]!;
          acc[2] += frame.data[i + 2]!;
          n += 1;
        }
      }
      data.set([acc[0]! / n, acc[1]! / n, acc[2]! / n, 255], (y * width + x) * 4);
    }
  }
  return { data, width, height };
}

/**
 * A large, smooth, deterministic texture with a palette, viewed through a
 * window at (offsetX, offsetY). Moving the offset simulates a camera pan.
 */
export function landscape(width: number, height: number, offsetX: number, offsetY: number, palette: [Rgb, Rgb]): Frame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x + offsetX;
      const v = y + offsetY;
      const t = 0.5 + 0.25 * Math.sin(u * 0.21) * Math.cos(v * 0.17) + 0.25 * Math.sin((u + 2 * v) * 0.05);
      const [a, b] = palette;
      data.set([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, 255], (y * width + x) * 4);
    }
  }
  return { data, width, height };
}
