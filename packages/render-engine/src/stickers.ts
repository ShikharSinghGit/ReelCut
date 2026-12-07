import type { LayerTransform } from './frame';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * Stickers: original vector artwork drawn with Canvas2D paths, so they look
 * identical in the preview, in the export worker and at any size, and need no
 * image files. Each draws into a 200-unit box centred on the origin.
 */
export interface StickerDefinition {
  id: string;
  name: string;
  category: StickerCategory;
  /** Draws the sticker at a clip-relative time (for its idle animation). */
  draw(ctx: Ctx2D, t: number): void;
}

export const STICKER_CATEGORIES = ['Reactions', 'Shapes', 'Labels', 'Arrows'] as const;
export type StickerCategory = (typeof STICKER_CATEGORIES)[number];

/** A sticker on screen at one moment. */
export interface StickerLayer {
  kind: 'sticker';
  key: string;
  stickerId: string;
  local: number;
  duration: number;
  transform: LayerTransform;
}

const TAU = Math.PI * 2;
const FONT = '"Geist", ui-sans-serif, system-ui, sans-serif';

function star(ctx: Ctx2D, points: number, outer: number, inner: number, rotation = -Math.PI / 2): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = rotation + (i * Math.PI) / points;
    if (i) ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
}

function heartPath(ctx: Ctx2D, s: number): void {
  ctx.beginPath();
  ctx.moveTo(0, 30 * s);
  ctx.bezierCurveTo(-10 * s, 20 * s, -80 * s, -10 * s, -80 * s, -40 * s);
  ctx.bezierCurveTo(-80 * s, -75 * s, -30 * s, -90 * s, 0, -55 * s);
  ctx.bezierCurveTo(30 * s, -90 * s, 80 * s, -75 * s, 80 * s, -40 * s);
  ctx.bezierCurveTo(80 * s, -10 * s, 10 * s, 20 * s, 0, 30 * s);
  ctx.closePath();
}

function label(ctx: Ctx2D, text: string, size: number, fill: string, stroke: string | null = null, strokeWidth = 0, y = 0): void {
  ctx.font = `900 ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  if (stroke && strokeWidth) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
    ctx.strokeText(text, 0, y);
  }
  ctx.fillStyle = fill;
  ctx.fillText(text, 0, y);
}

function outlined(ctx: Ctx2D, fill: string, stroke = '#111827', width = 8): void {
  ctx.lineJoin = 'round';
  ctx.lineWidth = width;
  ctx.strokeStyle = stroke;
  ctx.stroke();
  ctx.fillStyle = fill;
  ctx.fill();
}

function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  if ('roundRect' in ctx) ctx.roundRect(x, y, w, h, r);
  else (ctx as Ctx2D).rect(x, y, w, h);
}

export const STICKER_DEFINITIONS: readonly StickerDefinition[] = [
  {
    id: 'heart', name: 'Heart', category: 'Reactions',
    draw: (ctx, t) => {
      const beat = 1 + 0.08 * Math.max(0, Math.sin(t * TAU * 1.2));
      ctx.scale(beat, beat);
      ctx.translate(0, 25);
      heartPath(ctx, 1);
      outlined(ctx, '#ef4444', '#7f1d1d');
      ctx.beginPath();
      ctx.ellipse(-40, -50, 14, 9, -0.6, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fill();
    },
  },
  {
    id: 'fire', name: 'Fire', category: 'Reactions',
    draw: (ctx, t) => {
      const sway = Math.sin(t * 9) * 6;
      const flame = (w: number, h: number, colour: string) => {
        ctx.beginPath();
        ctx.moveTo(0, 80);
        ctx.bezierCurveTo(-w, 80, -w * 1.1, 10, -w * 0.4, -h * 0.4);
        ctx.quadraticCurveTo(-w * 0.2, -h * 0.1, sway, -h);
        ctx.quadraticCurveTo(w * 0.5, -h * 0.35, w * 0.55, -h * 0.15);
        ctx.bezierCurveTo(w * 1.1, 10, w, 80, 0, 80);
        ctx.closePath();
        ctx.fillStyle = colour;
        ctx.fill();
      };
      flame(70, 95, '#ea580c');
      flame(48, 60, '#f59e0b');
      flame(26, 28, '#fde68a');
    },
  },
  {
    id: 'hundred', name: '100', category: 'Reactions',
    draw: (ctx, t) => {
      ctx.rotate(-0.12 + Math.sin(t * 3) * 0.03);
      label(ctx, '100', 92, '#ef4444', '#ffffff', 10, -8);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(-78, 40, 156, 9);
      ctx.fillRect(-70, 56, 140, 9);
    },
  },
  {
    id: 'smiley', name: 'Smiley', category: 'Reactions',
    draw: (ctx, t) => {
      ctx.rotate(Math.sin(t * 2.4) * 0.12);
      ctx.beginPath();
      ctx.arc(0, 0, 80, 0, TAU);
      outlined(ctx, '#facc15', '#92400e');
      ctx.fillStyle = '#3f2a14';
      const blink = (t % 3) > 2.85 ? 0.15 : 1;
      for (const x of [-28, 28]) {
        ctx.beginPath();
        ctx.ellipse(x, -18, 9, 14 * blink, 0, 0, TAU);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(0, 8, 44, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#3f2a14';
      ctx.stroke();
    },
  },
  {
    id: 'shades', name: 'Shades', category: 'Reactions',
    draw: (ctx, t) => {
      ctx.translate(0, Math.sin(t * 2) * 4);
      ctx.fillStyle = '#111827';
      roundRect(ctx, -92, -32, 80, 56, 18);
      ctx.fill();
      roundRect(ctx, 12, -32, 80, 56, 18);
      ctx.fill();
      ctx.fillRect(-14, -24, 28, 10);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.moveTo(-80, -20);
      ctx.lineTo(-50, -20);
      ctx.lineTo(-74, 10);
      ctx.closePath();
      ctx.moveTo(24, -20);
      ctx.lineTo(54, -20);
      ctx.lineTo(30, 10);
      ctx.closePath();
      ctx.fill();
    },
  },
  {
    id: 'star', name: 'Star', category: 'Shapes',
    draw: (ctx, t) => {
      ctx.rotate(Math.sin(t * 1.5) * 0.2);
      star(ctx, 5, 88, 38);
      outlined(ctx, '#fbbf24', '#92400e');
    },
  },
  {
    id: 'sparkles', name: 'Sparkles', category: 'Shapes',
    draw: (ctx, t) => {
      const sparkle = (x: number, y: number, r: number, phase: number) => {
        const k = 0.6 + 0.4 * Math.abs(Math.sin(t * 3 + phase));
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(k, k);
        star(ctx, 4, r, r * 0.22, 0);
        ctx.fillStyle = '#fef9c3';
        ctx.shadowColor = '#fde047';
        ctx.shadowBlur = 18;
        ctx.fill();
        ctx.restore();
      };
      sparkle(-20, 10, 70, 0);
      sparkle(55, -50, 36, 1.7);
      sparkle(60, 55, 26, 3.1);
    },
  },
  {
    id: 'lightning', name: 'Lightning', category: 'Shapes',
    draw: (ctx, t) => {
      ctx.globalAlpha *= (t * 6) % 1 < 0.12 ? 0.6 : 1;
      ctx.beginPath();
      ctx.moveTo(20, -95);
      ctx.lineTo(-55, 10);
      ctx.lineTo(-5, 10);
      ctx.lineTo(-25, 95);
      ctx.lineTo(55, -15);
      ctx.lineTo(5, -15);
      ctx.closePath();
      outlined(ctx, '#facc15', '#713f12');
    },
  },
  {
    id: 'sun', name: 'Sun', category: 'Shapes',
    draw: (ctx, t) => {
      ctx.save();
      ctx.rotate(t * 0.6);
      ctx.fillStyle = '#f59e0b';
      for (let i = 0; i < 12; i++) {
        ctx.rotate(TAU / 12);
        ctx.beginPath();
        ctx.moveTo(-10, -58);
        ctx.lineTo(0, -95);
        ctx.lineTo(10, -58);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      ctx.beginPath();
      ctx.arc(0, 0, 52, 0, TAU);
      outlined(ctx, '#fde047', '#b45309', 6);
    },
  },
  {
    id: 'music', name: 'Music notes', category: 'Shapes',
    draw: (ctx, t) => {
      ctx.translate(0, Math.sin(t * 3) * 8);
      ctx.fillStyle = '#a78bfa';
      ctx.strokeStyle = '#a78bfa';
      ctx.lineWidth = 12;
      for (const [x, y] of [[-45, 50], [40, 30]] as const) {
        ctx.beginPath();
        ctx.ellipse(x, y, 24, 18, -0.4, 0, TAU);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.moveTo(-24, 45);
      ctx.lineTo(-24, -60);
      ctx.lineTo(61, -80);
      ctx.lineTo(61, 25);
      ctx.stroke();
      ctx.fillRect(-30, -66, 97, 20);
    },
  },
  {
    id: 'crown', name: 'Crown', category: 'Shapes',
    draw: (ctx, t) => {
      ctx.rotate(-0.1 + Math.sin(t * 2) * 0.05);
      ctx.beginPath();
      ctx.moveTo(-80, 50);
      ctx.lineTo(-90, -40);
      ctx.lineTo(-45, 0);
      ctx.lineTo(0, -65);
      ctx.lineTo(45, 0);
      ctx.lineTo(90, -40);
      ctx.lineTo(80, 50);
      ctx.closePath();
      outlined(ctx, '#fbbf24', '#78350f');
      for (const [x, c] of [[-40, '#ef4444'], [0, '#22d3ee'], [40, '#22c55e']] as const) {
        ctx.beginPath();
        ctx.arc(x, 28, 10, 0, TAU);
        ctx.fillStyle = c;
        ctx.fill();
      }
    },
  },
  {
    id: 'pin', name: 'Location', category: 'Shapes',
    draw: (ctx, t) => {
      ctx.translate(0, -Math.abs(Math.sin(t * 3)) * 14);
      ctx.beginPath();
      ctx.moveTo(0, 90);
      ctx.bezierCurveTo(-30, 40, -65, 5, -65, -30);
      ctx.arc(0, -30, 65, Math.PI, 0);
      ctx.bezierCurveTo(65, 5, 30, 40, 0, 90);
      ctx.closePath();
      outlined(ctx, '#ef4444', '#7f1d1d');
      ctx.beginPath();
      ctx.arc(0, -30, 24, 0, TAU);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    },
  },
  {
    id: 'ring', name: 'Circle it', category: 'Shapes',
    draw: (ctx, t) => {
      const p = Math.min(1, t / 0.5);
      ctx.beginPath();
      ctx.ellipse(0, 0, 92, 62, -0.15, -Math.PI / 2, -Math.PI / 2 + TAU * 1.08 * p);
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#ef4444';
      ctx.stroke();
    },
  },
  {
    id: 'wow', name: 'Wow burst', category: 'Labels',
    draw: (ctx, t) => {
      const k = 1 + 0.05 * Math.sin(t * 8);
      ctx.scale(k, k);
      star(ctx, 14, 95, 68);
      outlined(ctx, '#facc15', '#7c2d12');
      ctx.rotate(-0.12);
      label(ctx, 'WOW!', 52, '#dc2626', '#ffffff', 8);
    },
  },
  {
    id: 'new', name: 'New badge', category: 'Labels',
    draw: (ctx, t) => {
      ctx.rotate(Math.sin(t * 2) * 0.15);
      star(ctx, 16, 88, 74);
      outlined(ctx, '#ef4444', '#7f1d1d', 6);
      label(ctx, 'NEW', 46, '#ffffff');
    },
  },
  {
    id: 'omg', name: 'Speech bubble', category: 'Labels',
    draw: (ctx, t) => {
      ctx.translate(0, Math.sin(t * 2.5) * 4);
      ctx.beginPath();
      ctx.ellipse(0, -12, 90, 62, 0, 0, TAU);
      ctx.moveTo(-30, 40);
      ctx.lineTo(-55, 88);
      ctx.lineTo(5, 47);
      outlined(ctx, '#ffffff', '#111827', 7);
      label(ctx, 'OMG', 50, '#111827', null, 0, -12);
    },
  },
  {
    id: 'sale', name: 'Sale tag', category: 'Labels',
    draw: (ctx, t) => {
      ctx.rotate(-0.2 + Math.sin(t * 2.2) * 0.08);
      ctx.beginPath();
      ctx.moveTo(-95, -38);
      ctx.lineTo(55, -38);
      ctx.lineTo(95, 0);
      ctx.lineTo(55, 38);
      ctx.lineTo(-95, 38);
      ctx.closePath();
      outlined(ctx, '#22c55e', '#14532d', 6);
      ctx.beginPath();
      ctx.arc(62, 0, 8, 0, TAU);
      ctx.fillStyle = '#14532d';
      ctx.fill();
      ctx.translate(-14, 2);
      label(ctx, 'SALE', 46, '#ffffff');
    },
  },
  {
    id: 'check', name: 'Check', category: 'Labels',
    draw: (ctx, t) => {
      const p = Math.min(1, t / 0.4);
      ctx.beginPath();
      ctx.arc(0, 0, 80, 0, TAU);
      outlined(ctx, '#22c55e', '#14532d', 6);
      ctx.beginPath();
      ctx.moveTo(-38, 2);
      ctx.lineTo(-38 + 28 * Math.min(1, p * 2), 2 + 28 * Math.min(1, p * 2));
      if (p > 0.5) ctx.lineTo(-10 + 52 * (p * 2 - 1), 30 - 62 * (p * 2 - 1));
      ctx.lineWidth = 16;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    },
  },
  {
    id: 'arrow-right', name: 'Arrow right', category: 'Arrows',
    draw: (ctx, t) => {
      ctx.translate(Math.sin(t * 5) * 10, 0);
      ctx.beginPath();
      ctx.moveTo(-90, -22);
      ctx.lineTo(20, -22);
      ctx.lineTo(20, -60);
      ctx.lineTo(92, 0);
      ctx.lineTo(20, 60);
      ctx.lineTo(20, 22);
      ctx.lineTo(-90, 22);
      ctx.closePath();
      outlined(ctx, '#ffffff', '#111827', 8);
    },
  },
  {
    id: 'arrow-down', name: 'Arrow down', category: 'Arrows',
    draw: (ctx, t) => {
      ctx.translate(0, Math.sin(t * 5) * 10);
      ctx.rotate(Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(-90, -22);
      ctx.lineTo(20, -22);
      ctx.lineTo(20, -60);
      ctx.lineTo(92, 0);
      ctx.lineTo(20, 60);
      ctx.lineTo(20, 22);
      ctx.lineTo(-90, 22);
      ctx.closePath();
      outlined(ctx, '#facc15', '#111827', 8);
    },
  },
  {
    id: 'arrow-curve', name: 'Curved arrow', category: 'Arrows',
    draw: (ctx, t) => {
      const p = Math.min(1, t / 0.5);
      ctx.beginPath();
      ctx.moveTo(-80, 60);
      ctx.quadraticCurveTo(-60 + 0 * p, -80, 60 * p, -40 * p);
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      if (p >= 1) {
        ctx.beginPath();
        ctx.moveTo(75, -35);
        ctx.lineTo(35, -70);
        ctx.lineTo(40, -15);
        ctx.closePath();
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
    },
  },
  {
    id: 'tap', name: 'Tap here', category: 'Arrows',
    draw: (ctx, t) => {
      const ripple = (t * 1.2) % 1;
      ctx.beginPath();
      ctx.arc(0, -10, 30 + ripple * 60, 0, TAU);
      ctx.lineWidth = 6;
      ctx.strokeStyle = `rgba(255,255,255,${(1 - ripple).toFixed(3)})`;
      ctx.stroke();
      roundRect(ctx, -60, 40, 120, 44, 22);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.translate(0, 62);
      label(ctx, 'TAP', 30, '#111827');
      ctx.translate(0, -62);
      ctx.beginPath();
      ctx.arc(0, -10, 24, 0, TAU);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    },
  },
];

const BY_ID = new Map(STICKER_DEFINITIONS.map((d) => [d.id, d]));

export function stickerDefinition(id: string): StickerDefinition | null {
  return BY_ID.get(id) ?? null;
}

/** A sticker's size at scale 1: a quarter of the frame's short edge, plus its 200-unit drawing box. */
export const STICKER_FRACTION = 0.28;

const easeOutBack = (p: number) => {
  const c = 1.70158;
  const x = Math.min(1, Math.max(0, p)) - 1;
  return 1 + (c + 1) * x * x * x + c * x * x;
};

/**
 * Draws a sticker layer onto a canvas covering the whole output frame.
 * `scale` converts output pixels (transform offsets) to canvas pixels.
 * Stickers pop in over their first quarter second and fade out at the end.
 */
export function drawSticker(ctx: Ctx2D, layer: StickerLayer, canvasW: number, canvasH: number, scale: number): void {
  const def = stickerDefinition(layer.stickerId);
  if (!def) return;
  const t = layer.transform;
  const pop = 0.4 + 0.6 * easeOutBack(layer.local / 0.25);
  const alpha = t.opacity * Math.min(1, layer.local / 0.08, (layer.duration - layer.local) / 0.15);
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.translate(canvasW / 2 + t.x * scale, canvasH / 2 + t.y * scale);
  ctx.rotate((t.rotation * Math.PI) / 180);
  const unit = (Math.min(canvasW, canvasH) * STICKER_FRACTION) / 200;
  ctx.scale(unit * t.scale * pop, unit * t.scale * pop);
  def.draw(ctx, layer.local);
  ctx.restore();
}

/** Changes whenever the drawn sticker would change. Stickers animate, so the time is part of it. */
export function stickerSignature(layer: StickerLayer, width: number, height: number): string {
  const t = layer.transform;
  return [layer.key, layer.stickerId, width, height, Math.round(layer.local * 30), t.x, t.y, t.scale, t.rotation, t.opacity].join('|');
}
