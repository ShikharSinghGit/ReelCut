import { cssFilterFor, type EffectUniforms, type GradeParams } from '@reelai/effects-library';
import type { BlendMode } from '@reelai/shared-types';
import type { Compositor, FrameSource } from './compositor';
import type { FrameDescription, LayerTransform, MediaLayer, TransitionLayer } from './frame';
import { sourceSize } from './source';
import { drawSticker } from './stickers';
import { drawText } from './text';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const COMPOSITE: Record<BlendMode, GlobalCompositeOperation> = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  lighten: 'lighten',
  darken: 'darken',
  add: 'lighter',
};

/**
 * Fallback compositor for browsers without WebGL2. It draws with Canvas2D
 * transforms and CSS filters, so it is an approximation of the WebGL output:
 * exposure, contrast, saturation, hue, black and white, warmth (as sepia),
 * blur, vignette, flash, zoom, shake, blend modes and the dissolve, dip, slide,
 * wipe and circle transitions match closely. Split toning, highlights and
 * shadows, grain, RGB split, glitch and glow are not drawn.
 */
export class Canvas2DCompositor implements Compositor {
  readonly kind = 'canvas2d' as const;
  private scratch: OffscreenCanvas | HTMLCanvasElement | null = null;

  constructor(private readonly canvas: HTMLCanvasElement | OffscreenCanvas, private readonly ctx: Ctx) {}

  static create(canvas: HTMLCanvasElement | OffscreenCanvas): Canvas2DCompositor | null {
    const ctx = canvas.getContext('2d', { alpha: false }) as Ctx | null;
    return ctx ? new Canvas2DCompositor(canvas, ctx) : null;
  }

  resize(width: number, height: number): void {
    this.canvas.width = Math.max(2, Math.round(width));
    this.canvas.height = Math.max(2, Math.round(height));
  }

  private scratchCanvas(): OffscreenCanvas | HTMLCanvasElement {
    const { width, height } = this.canvas;
    if (!this.scratch) {
      this.scratch = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : document.createElement('canvas');
    }
    if (this.scratch.width !== width || this.scratch.height !== height) {
      this.scratch.width = width;
      this.scratch.height = height;
    }
    return this.scratch;
  }

  private drawMedia(ctx: Ctx, frame: FrameDescription, layer: MediaLayer, source: FrameSource, alpha: number, offset: [number, number] = [0, 0], extraScale = 1): void {
    const size = sourceSize(source);
    if (!size) return;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const t: LayerTransform = layer.transform;
    const fx: EffectUniforms = layer.fx;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, t.opacity * alpha));
    const filters = [cssFilterFor(layer.grade)];
    if (fx.blur > 0) filters.push(`blur(${(fx.blur * W * 0.6).toFixed(1)}px)`);
    ctx.filter = filters.filter((f) => f !== 'none').join(' ') || 'none';
    ctx.translate(W / 2 + (t.x / frame.width) * W + fx.offsetX * W + offset[0] * W, H / 2 + (t.y / frame.height) * H + fx.offsetY * H + offset[1] * H);
    ctx.rotate((t.rotation * Math.PI) / 180);
    const scale = t.scale * fx.zoom * extraScale;
    ctx.scale(scale, scale);
    const cover = Math.max(W / size.width, H / size.height);
    const { top, right, bottom, left } = t.crop;
    const sx = left * size.width;
    const sy = top * size.height;
    const sw = size.width * (1 - left - right);
    const sh = size.height * (1 - top - bottom);
    const dw = size.width * cover;
    const dh = size.height * cover;
    ctx.drawImage(source as CanvasImageSource, sx, sy, sw, sh, -dw / 2 + left * dw, -dh / 2 + top * dh, sw * cover, sh * cover);
    ctx.restore();
    this.overlays(ctx, layer.grade, fx, alpha);
  }

  /** Flash and vignette, which CSS filters cannot express. */
  private overlays(ctx: Ctx, grade: GradeParams, fx: EffectUniforms, alpha: number): void {
    const W = this.canvas.width;
    const H = this.canvas.height;
    if (grade.vignette > 0) {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.hypot(W, H) * 0.2, W / 2, H / 2, Math.hypot(W, H) * 0.5);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, `rgba(0,0,0,${(Math.min(1, grade.vignette) * 0.8 * alpha).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    if (fx.flash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${(Math.min(1, fx.flash) * alpha).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  private drawTransition(ctx: Ctx, frame: FrameDescription, layer: TransitionLayer, sources: (key: string) => FrameSource | null): void {
    const from = sources(layer.from.key);
    const to = sources(layer.to.key);
    const p = layer.progress;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const draw = (l: MediaLayer, src: FrameSource | null, alpha: number, offset?: [number, number], scale?: number) => {
      if (src) this.drawMedia(ctx, frame, l, src, alpha, offset, scale);
    };
    const dip = (colour: string) => {
      if (p < 0.5) {
        draw(layer.from, from, 1);
        ctx.fillStyle = colour;
        ctx.globalAlpha = p * 2;
        ctx.fillRect(0, 0, W, H);
      } else {
        ctx.fillStyle = colour;
        ctx.globalAlpha = 1;
        ctx.fillRect(0, 0, W, H);
        draw(layer.to, to, p * 2 - 1);
      }
      ctx.globalAlpha = 1;
    };
    const clipped = (rect: [number, number, number, number] | null, arc: number | null, l: MediaLayer, src: FrameSource | null) => {
      ctx.save();
      ctx.beginPath();
      if (rect) ctx.rect(...rect);
      if (arc !== null) ctx.arc(W / 2, H / 2, arc, 0, Math.PI * 2);
      ctx.clip();
      draw(l, src, 1);
      ctx.restore();
    };
    switch (layer.transitionId) {
      case 'fade-black':
        return dip('#000');
      case 'fade-white':
        return dip('#fff');
      case 'slide-left':
      case 'whip-pan':
        draw(layer.from, from, 1, [-p, 0]);
        return draw(layer.to, to, 1, [1 - p, 0]);
      case 'slide-right':
        draw(layer.from, from, 1, [p, 0]);
        return draw(layer.to, to, 1, [p - 1, 0]);
      case 'slide-up':
        draw(layer.from, from, 1, [0, -p]);
        return draw(layer.to, to, 1, [0, 1 - p]);
      case 'slide-down':
        draw(layer.from, from, 1, [0, p]);
        return draw(layer.to, to, 1, [0, p - 1]);
      case 'wipe-left':
        draw(layer.from, from, 1);
        return clipped([W * (1 - p), 0, W * p, H], null, layer.to, to);
      case 'wipe-right':
        draw(layer.from, from, 1);
        return clipped([0, 0, W * p, H], null, layer.to, to);
      case 'circle-open':
        draw(layer.from, from, 1);
        return clipped(null, (p * Math.hypot(W, H)) / 2, layer.to, to);
      case 'zoom':
        draw(layer.from, from, 1 - p, undefined, 1 + p * 0.6);
        return draw(layer.to, to, p, undefined, 1.6 - p * 0.6);
      case 'flash-cut': {
        draw(p < 0.5 ? layer.from : layer.to, p < 0.5 ? from : to, 1);
        const w = 1 - Math.min(1, Math.abs(p - 0.5) / 0.5);
        ctx.fillStyle = '#fff';
        ctx.globalAlpha = w * w;
        ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 1;
        return;
      }
      case 'zoom-out':
        draw(layer.to, to, 1, undefined, 1.15 - 0.15 * p);
        return draw(layer.from, from, 1 - Math.max(0, (p - 0.6) / 0.4), undefined, Math.max(0.001, 1 - p));
      case 'spin':
        // Rotation is not drawn here; the shot shrinks through the cut instead.
        return p < 0.5 ? draw(layer.from, from, 1, undefined, 1 - p * 0.9) : draw(layer.to, to, 1, undefined, 0.1 + (p - 0.5) * 1.8);
      case 'wipe-up':
        draw(layer.from, from, 1);
        return clipped([0, H * (1 - p), W, H * p], null, layer.to, to);
      case 'wipe-down':
        draw(layer.from, from, 1);
        return clipped([0, 0, W, H * p], null, layer.to, to);
      case 'doors':
        draw(layer.to, to, 1);
        clipped([0, 0, W * 0.5 * (1 - p), H], null, layer.from, from);
        return clipped([W * (0.5 + 0.5 * p), 0, W * 0.5 * (1 - p), H], null, layer.from, from);
      case 'diagonal-wipe':
        draw(layer.from, from, 1);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(0, H);
        ctx.lineTo(0, H - 2 * H * p);
        ctx.lineTo(2 * W * p, H);
        ctx.closePath();
        ctx.clip();
        draw(layer.to, to, 1);
        ctx.restore();
        return;
      default:
        draw(layer.from, from, 1);
        return draw(layer.to, to, p);
    }
  }

  render(frame: FrameDescription, sources: (key: string) => FrameSource | null): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    for (const layer of frame.layers) {
      if (layer.kind === 'media') {
        const src = sources(layer.key);
        if (!src) continue;
        ctx.globalCompositeOperation = COMPOSITE[layer.blend] ?? 'source-over';
        this.drawMedia(ctx, frame, layer, src, 1);
        ctx.globalCompositeOperation = 'source-over';
      } else if (layer.kind === 'transition') {
        this.drawTransition(ctx, frame, layer, sources);
      } else if (layer.kind === 'text') {
        drawText(ctx, layer, W, H, H / frame.height);
      } else if (layer.kind === 'sticker') {
        drawSticker(ctx, layer, W, H, H / frame.height);
      } else {
        const scratch = this.scratchCanvas();
        const sctx = scratch.getContext('2d') as Ctx;
        sctx.drawImage(this.canvas as CanvasImageSource, 0, 0);
        ctx.save();
        ctx.filter = cssFilterFor(layer.grade);
        const z = layer.fx.zoom;
        ctx.translate(W / 2 + layer.fx.offsetX * W, H / 2 + layer.fx.offsetY * H);
        ctx.scale(z, z);
        ctx.drawImage(scratch as CanvasImageSource, -W / 2, -H / 2);
        ctx.restore();
        this.overlays(ctx, layer.grade, layer.fx, 1);
      }
    }
  }

  releaseSources(): void {}

  destroy(): void {
    this.scratch = null;
  }
}
