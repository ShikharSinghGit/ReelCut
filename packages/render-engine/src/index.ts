import { Canvas2DCompositor } from './canvas2d';
import type { Compositor } from './compositor';
import { WebGLCompositor } from './webgl';

export * from './frame';
export type { Compositor, FrameSource } from './compositor';
export { sourceSize } from './source';
export { drawText, tokens, wrap, activeWord, textSignature, type TextLayer } from './text';
export { drawSticker, stickerDefinition, stickerSignature, STICKER_DEFINITIONS, STICKER_CATEGORIES, STICKER_FRACTION, type StickerDefinition, type StickerCategory, type StickerLayer } from './stickers';
export { ensureFonts } from './fonts';
export { WebGLCompositor } from './webgl';
export { Canvas2DCompositor } from './canvas2d';

/**
 * Creates the best compositor this browser supports: WebGL2, else Canvas2D.
 * Returns null only if the canvas supports neither.
 */
export function createCompositor(canvas: HTMLCanvasElement | OffscreenCanvas, prefer: 'webgl2' | 'canvas2d' = 'webgl2'): Compositor | null {
  if (prefer === 'webgl2') {
    const gl = WebGLCompositor.create(canvas);
    if (gl) return gl;
  }
  return Canvas2DCompositor.create(canvas);
}
