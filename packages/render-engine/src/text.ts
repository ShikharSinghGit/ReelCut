import type { CaptionWord, TextStyle } from '@reelai/shared-types';
import type { LayerTransform } from './frame';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Text on screen at one moment. */
export interface TextLayer {
  kind: 'text';
  key: string;
  text: string;
  style: TextStyle;
  words: CaptionWord[];
  animation: string;
  /** Seconds into the clip, and its length. */
  local: number;
  duration: number;
  transform: LayerTransform;
}

interface Token {
  text: string;
  /** Index into layer.words, or -1 for text without timing. */
  word: number;
}

const CONTINUOUS = new Set(['wave', 'pulse', 'shake', 'letters', 'words', 'rise']);
const FALLBACK_FONTS = 'ui-sans-serif, system-ui, sans-serif';
const fontString = (style: TextStyle, px: number) => `${style.italic ? 'italic ' : ''}${Math.round(style.fontWeight)} ${px.toFixed(1)}px "${style.fontFamily}", ${FALLBACK_FONTS}`;

/** Words of the caption. Timed words come from speech; plain text is split on spaces. */
export function tokens(layer: Pick<TextLayer, 'text' | 'words' | 'style'>): Token[] {
  const up = (s: string) => (layer.style.uppercase ? s.toUpperCase() : s);
  if (layer.words.length) return layer.words.map((w, i) => ({ text: up(w.text.trim()), word: i })).filter((t) => t.text);
  return layer.text.split(/\s+/).filter(Boolean).map((t) => ({ text: up(t), word: -1 }));
}

/** Breaks tokens into lines no wider than maxWidth. A single over-long word gets its own line. */
export function wrap(items: Token[], maxWidth: number, measure: (s: string) => number): Token[][] {
  const lines: Token[][] = [];
  let line: Token[] = [];
  for (const t of items) {
    const candidate = [...line, t].map((x) => x.text).join(' ');
    if (line.length && measure(candidate) > maxWidth) {
      lines.push(line);
      line = [t];
    } else line.push(t);
  }
  if (line.length) lines.push(line);
  return lines;
}

/** Index of the word being spoken at a clip-relative time, or -1. */
export function activeWord(words: CaptionWord[], local: number): number {
  for (let i = words.length - 1; i >= 0; i--) if (local >= words[i]!.start - 1e-6) return local <= words[i]!.end + 0.25 || i === words.length - 1 ? i : -1;
  return -1;
}

const clamp01 = (p: number) => Math.min(1, Math.max(0, p));
const easeOutBack = (p: number) => {
  const c = 1.70158;
  const x = clamp01(p) - 1;
  return 1 + (c + 1) * x * x * x + c * x * x;
};
const easeOutCubic = (p: number) => 1 - (1 - clamp01(p)) ** 3;
const easeOutBounce = (p: number) => {
  const x = clamp01(p);
  const n = 7.5625;
  const d = 2.75;
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x - 1.5 / d) ** 2 + 0.75;
  if (x < 2.5 / d) return n * (x - 2.25 / d) ** 2 + 0.9375;
  return n * (x - 2.625 / d) ** 2 + 0.984375;
};

/** Entrance length for animated text, in seconds. */
const IN_SEC = 0.4;
/** Animations that fade out at the end of the clip. */
const FADES_OUT = new Set(['fade', 'slide-up', 'slide-down', 'slide-left', 'zoom-in', 'bounce', 'blur-in', 'spin', 'wave', 'letters', 'words', 'rise', 'pulse', 'shake']);
/** Animations that reveal tokens over the first 60% of the clip, without speech timings. */
const REVEALS = new Set(['letters', 'words', 'rise']);

/** Whole-block motion of an animation at a moment: offset, scale, rotation, alpha and blur. */
function blockMotion(animation: string, local: number, duration: number, px: number, canvasW: number, canvasH: number) {
  const m = { dx: 0, dy: 0, scale: 1, rotate: 0, alpha: 1, blur: 0 };
  const inP = local / Math.min(IN_SEC, duration / 2);
  const edge = Math.min(0.25, duration / 4);
  if (FADES_OUT.has(animation)) m.alpha *= clamp01((duration - local) / Math.max(0.01, edge));
  switch (animation) {
    case 'fade':
      m.alpha *= clamp01(local / Math.max(0.01, Math.min(0.15, duration / 4)));
      break;
    case 'pop':
      m.scale = 0.75 + 0.25 * easeOutBack(local / 0.22);
      m.alpha *= clamp01(local / 0.08);
      break;
    case 'slide-up':
      m.dy = (1 - easeOutCubic(inP)) * px * 1.6;
      m.alpha *= clamp01(inP * 1.5);
      break;
    case 'slide-down':
      m.dy = -(1 - easeOutCubic(inP)) * px * 1.6;
      m.alpha *= clamp01(inP * 1.5);
      break;
    case 'slide-left':
      m.dx = (1 - easeOutCubic(inP)) * canvasW * 0.35;
      m.alpha *= clamp01(inP * 1.5);
      break;
    case 'zoom-in':
      m.scale = 0.2 + 0.8 * easeOutBack(inP);
      m.alpha *= clamp01(inP * 2);
      break;
    case 'bounce':
      m.dy = -(1 - easeOutBounce(local / Math.min(0.8, duration / 2))) * canvasH * 0.18;
      m.alpha *= clamp01(local / 0.06);
      break;
    case 'blur-in':
      m.blur = (1 - easeOutCubic(inP)) * px * 0.35;
      m.scale = 1.08 - 0.08 * easeOutCubic(inP);
      m.alpha *= clamp01(inP * 1.2);
      break;
    case 'spin':
      m.rotate = -(1 - easeOutCubic(inP)) * Math.PI;
      m.scale = easeOutBack(inP);
      m.alpha *= clamp01(inP * 2);
      break;
    case 'pulse':
      m.scale = (0.85 + 0.15 * easeOutBack(inP)) * (1 + 0.06 * Math.sin(local * Math.PI * 3));
      m.alpha *= clamp01(inP * 2);
      break;
    case 'shake': {
      const k = local < 0.6 ? 1 : 0.25;
      m.dx = (Math.sin(local * 61) * 0.6 + Math.sin(local * 37) * 0.4) * px * 0.06 * k;
      m.dy = (Math.sin(local * 53 + 1) * 0.6 + Math.sin(local * 29) * 0.4) * px * 0.05 * k;
      m.alpha *= clamp01(local / 0.06);
      break;
    }
  }
  return m;
}

/**
 * Draws a text layer onto a 2D canvas covering the whole output frame.
 * `scale` converts output pixels (style sizes, transform offsets) to canvas pixels.
 * Animations:
 * - whole block: fade, pop, slide up/down/in, zoom in, bounce, blur in, spin, pulse, shake;
 * - per word without speech timings: wave (words bob), words (appear one by
 *   one), rise (words float up into place), letters (typed letter by letter);
 * - following speech timings: karaoke, word-pop and typewriter.
 * Animated text fades out over its last quarter second.
 */
export function drawText(ctx: Ctx2D, layer: TextLayer, canvasW: number, canvasH: number, scale: number): void {
  const { style, transform: t, animation, local, duration } = layer;
  const px = Math.max(1, style.fontSize * scale);
  const items = tokens(layer);
  if (!items.length) return;
  ctx.save();
  ctx.font = fontString(style, px);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  const spacing = (style.letterSpacing ?? 0) * scale;
  const canSpace = 'letterSpacing' in ctx;
  if (canSpace) (ctx as CanvasRenderingContext2D).letterSpacing = `${spacing.toFixed(2)}px`;
  const space = ctx.measureText(' ').width;
  const lines = wrap(items, canvasW * 0.86, (s) => ctx.measureText(s).width);
  const lineH = px * (style.lineHeight ?? 1.22);

  const motion = blockMotion(animation, local, duration, px, canvasW, canvasH);
  const alpha = t.opacity * motion.alpha;
  if (alpha <= 0) {
    ctx.restore();
    return;
  }
  ctx.globalAlpha = Math.min(1, Math.max(0, alpha));
  if (motion.blur > 0.3 && 'filter' in ctx) ctx.filter = `blur(${motion.blur.toFixed(1)}px)`;
  const cx = canvasW / 2 + t.x * scale + motion.dx;
  const cy = canvasH / 2 + t.y * scale + motion.dy;
  ctx.translate(cx, cy);
  ctx.rotate((t.rotation * Math.PI) / 180 + motion.rotate);
  ctx.scale(t.scale * motion.scale, t.scale * motion.scale);

  const current = activeWord(layer.words, local);
  const blockH = lines.length * lineH;
  // Reveal animations without speech timings: progress through the tokens or letters.
  const revealSpan = Math.max(0.2, duration * 0.6);
  const totalTokens = items.length;
  const totalChars = items.reduce((a, tk) => a + tk.text.length, 0);
  const charsShown = animation === 'letters' ? Math.floor(clamp01(local / revealSpan) * totalChars + 1e-6) : totalChars;
  let tokenIndex = 0;
  let charIndex = 0;
  lines.forEach((line, li) => {
    const widths = line.map((tk) => ctx.measureText(tk.text).width);
    const lineW = widths.reduce((a, w) => a + w, 0) + space * (line.length - 1);
    let x = style.align === 'left' ? -canvasW * 0.43 : style.align === 'right' ? canvasW * 0.43 - lineW : -lineW / 2;
    const y = -blockH / 2 + lineH * (li + 0.5);
    const visible = line.filter((tk) => animation !== 'typewriter' || tk.word < 0 || local >= layer.words[tk.word]!.start - 1e-6);
    if (style.backgroundColor && visible.length) {
      const padX = px * 0.35;
      const padY = px * 0.12;
      const shownW = animation === 'typewriter' ? widths.slice(0, visible.length).reduce((a, w) => a + w, 0) + space * (visible.length - 1) : lineW;
      ctx.fillStyle = style.backgroundColor;
      const r = px * 0.22;
      const bx = x - padX;
      const by = y - lineH / 2 - padY + px * 0.05;
      const bw = shownW + padX * 2;
      const bh = lineH + padY * 2;
      ctx.beginPath();
      if ('roundRect' in ctx) ctx.roundRect(bx, by, bw, bh, r);
      else (ctx as Ctx2D).rect(bx, by, bw, bh);
      ctx.fill();
    }
    line.forEach((tk, i) => {
      const w = widths[i]!;
      const index = tokenIndex++;
      const firstChar = charIndex;
      charIndex += tk.text.length;
      if (animation === 'typewriter' && tk.word >= 0 && local < layer.words[tk.word]!.start - 1e-6) {
        x += w + space;
        return;
      }
      let text = tk.text;
      let tokenAlpha = 1;
      let dy = 0;
      if (animation === 'letters') {
        if (charsShown <= firstChar) {
          x += w + space;
          return;
        }
        text = tk.text.slice(0, charsShown - firstChar);
      } else if (REVEALS.has(animation)) {
        const at = (index / Math.max(1, totalTokens)) * revealSpan;
        const p = (local - at) / 0.22;
        if (p <= 0) {
          x += w + space;
          return;
        }
        tokenAlpha = clamp01(p);
        if (animation === 'rise') dy = (1 - easeOutCubic(p)) * px * 0.6;
      } else if (animation === 'wave') {
        dy = Math.sin(local * 5 - index * 0.8) * px * 0.14;
      }
      let fill = style.color;
      let wordScale = 1;
      const isCurrent = tk.word >= 0 && tk.word === current;
      if (style.highlightColor && tk.word >= 0) {
        if (animation === 'karaoke' && current >= 0 && tk.word <= current) fill = style.highlightColor;
        if (animation === 'word-pop' && isCurrent) {
          fill = style.highlightColor;
          const since = local - layer.words[tk.word]!.start;
          wordScale = 1 + 0.18 * Math.max(0, 1 - since / 0.25);
        }
      }
      ctx.save();
      if (tokenAlpha < 1) ctx.globalAlpha *= tokenAlpha;
      ctx.translate(x + w / 2, y + dy);
      ctx.scale(wordScale, wordScale);
      if (style.shadow) {
        ctx.shadowColor = style.highlightColor && animation !== 'karaoke' && animation !== 'word-pop' ? style.highlightColor : 'rgba(0,0,0,0.8)';
        ctx.shadowBlur = style.shadow * scale;
      }
      if (style.strokeColor && style.strokeWidth > 0) {
        ctx.strokeStyle = style.strokeColor;
        ctx.lineWidth = style.strokeWidth * scale * 2;
        ctx.strokeText(text, -w / 2, 0);
        ctx.shadowBlur = 0;
      }
      ctx.fillStyle = fill;
      ctx.fillText(text, -w / 2, 0);
      ctx.restore();
      x += w + space;
    });
  });
  ctx.restore();
}

/** A string that changes whenever the drawn text would change, for texture caching. */
export function textSignature(layer: TextLayer, width: number, height: number): string {
  const word = activeWord(layer.words, layer.local);
  const t = layer.transform;
  // Everything but plain and speech-timed karaoke or typewriter text moves over time.
  const animated = layer.animation !== 'none' && layer.animation !== 'karaoke' && layer.animation !== 'typewriter';
  const edge = Math.min(0.25, layer.duration / 4);
  // Static after the entrance and before the exit, except for continuous animations.
  const settled = !CONTINUOUS.has(layer.animation) && layer.local > 1 && layer.local < layer.duration - edge && layer.animation !== 'word-pop';
  const time = animated && !settled ? Math.round(layer.local * 60) : animated ? -1 : 0;
  const shown = layer.animation === 'typewriter' ? layer.words.filter((w) => w.start <= layer.local).length : 0;
  return [layer.key, width, height, word, time, shown, t.x, t.y, t.scale, t.rotation, t.opacity, layer.text, JSON.stringify(layer.style)].join('|');
}
