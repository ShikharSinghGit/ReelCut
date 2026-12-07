import type { FrameDescription } from './frame';

/** Anything a frame can be drawn from: a playing video element, a decoded VideoFrame, a bitmap or a canvas. */
export type FrameSource = HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | ImageBitmap | OffscreenCanvas | VideoFrame;

export interface Compositor {
  readonly kind: 'webgl2' | 'canvas2d';
  /** Sets the drawing buffer size in pixels. */
  resize(width: number, height: number): void;
  /** Draws a frame. Layers whose source is missing are skipped. */
  render(frame: FrameDescription, sources: (key: string) => FrameSource | null): void;
  /** Frees GPU memory held for sources not in `keep`. */
  releaseSources(keep: ReadonlySet<string>): void;
  destroy(): void;
}
