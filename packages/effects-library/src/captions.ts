import type { TextStyle } from '@reelai/shared-types';

/**
 * Fonts bundled with the app and loaded by both the preview and the export,
 * so captions look identical in both. System fonts are not offered: they
 * differ between devices.
 */
export const CAPTION_FONTS = [
  { family: 'Geist', file: 'Geist-Variable.woff2', label: 'Geist Sans' },
  { family: 'Geist Mono', file: 'GeistMono-Variable.woff2', label: 'Geist Mono' },
  { family: 'Geist Serif', file: 'GeistSerifVF.woff2', label: 'Geist Serif' },
  { family: 'Geist Pixel', file: 'GeistPixelVF.woff2', label: 'Geist Pixel' },
] as const;

export const TEXT_ANIMATIONS = {
  none: 'None',
  fade: 'Fade',
  pop: 'Pop in',
  'slide-up': 'Slide up',
  'slide-down': 'Slide down',
  'slide-left': 'Slide in from right',
  'zoom-in': 'Zoom in',
  bounce: 'Bounce',
  'blur-in': 'Blur in',
  spin: 'Spin in',
  wave: 'Wave',
  'letters': 'Letter by letter',
  'words': 'Word by word',
  rise: 'Rising words',
  pulse: 'Pulse',
  shake: 'Shake',
  karaoke: 'Karaoke',
  'word-pop': 'Word pop',
  typewriter: 'Typewriter',
} as const;
export type TextAnimationId = keyof typeof TEXT_ANIMATIONS;

/** Animations that follow spoken word timings, so they need a caption made from speech. */
export const WORD_TIMED_ANIMATIONS: ReadonlySet<string> = new Set(['karaoke', 'word-pop', 'typewriter']);

/** Animations that change over the whole clip (not only at the start), so the renderer redraws every frame. */
export const CONTINUOUS_ANIMATIONS: ReadonlySet<string> = new Set(['wave', 'pulse', 'shake', 'letters', 'words', 'rise']);

export interface CaptionTemplate {
  id: string;
  name: string;
  description: string;
  /** Sizes are for a 1080-pixel short edge and scale with the output. */
  style: TextStyle;
  animation: TextAnimationId;
  /** Vertical position as a fraction of the frame height below the centre (negative is above). */
  positionY: number;
  /** Longest caption line, in characters. Short lines suit punchy styles. */
  maxChars: number;
  /** Most lines per caption. */
  maxLines: number;
}

const base: TextStyle = {
  fontFamily: 'Geist',
  fontSize: 64,
  fontWeight: 700,
  color: '#ffffff',
  align: 'center',
  strokeColor: null,
  strokeWidth: 0,
  backgroundColor: null,
  highlightColor: null,
  uppercase: false,
  shadow: 0,
};

/** Original caption looks. Colours and layouts are ReelAI Studio's own. */
export const CAPTION_TEMPLATES: readonly CaptionTemplate[] = [
  {
    id: 'classic', name: 'Classic', description: 'White with a dark outline. Readable on anything.',
    style: { ...base, fontSize: 60, strokeColor: '#000000', strokeWidth: 7 }, animation: 'fade', positionY: 0.3, maxChars: 32, maxLines: 2,
  },
  {
    id: 'bold-pop', name: 'Bold Pop', description: 'Big uppercase words; the one being spoken pops in yellow.',
    style: { ...base, fontSize: 84, fontWeight: 900, uppercase: true, strokeColor: '#000000', strokeWidth: 9, highlightColor: '#facc15' }, animation: 'word-pop', positionY: 0.16, maxChars: 16, maxLines: 2,
  },
  {
    id: 'karaoke', name: 'Karaoke', description: 'Words light up in cyan as they are spoken.',
    style: { ...base, fontSize: 64, fontWeight: 800, color: 'rgba(255,255,255,0.6)', highlightColor: '#22d3ee', shadow: 10 }, animation: 'karaoke', positionY: 0.28, maxChars: 28, maxLines: 2,
  },
  {
    id: 'boxed', name: 'Boxed', description: 'White text on a dark band that pops in.',
    style: { ...base, fontSize: 54, fontWeight: 600, backgroundColor: 'rgba(0,0,0,0.72)' }, animation: 'pop', positionY: 0.3, maxChars: 30, maxLines: 2,
  },
  {
    id: 'neon', name: 'Neon', description: 'Glowing violet for night and music edits.',
    style: { ...base, fontSize: 66, fontWeight: 800, color: '#f5d0fe', highlightColor: '#a78bfa', shadow: 26 }, animation: 'fade', positionY: 0.26, maxChars: 26, maxLines: 2,
  },
  {
    id: 'minimal', name: 'Minimal', description: 'Small and quiet, low in the frame.',
    style: { ...base, fontSize: 44, fontWeight: 500, shadow: 6 }, animation: 'none', positionY: 0.38, maxChars: 40, maxLines: 2,
  },
  {
    id: 'typewriter', name: 'Typewriter', description: 'Monospace words appear as they are spoken.',
    style: { ...base, fontFamily: 'Geist Mono', fontSize: 52, fontWeight: 600, backgroundColor: 'rgba(12,15,29,0.8)' }, animation: 'typewriter', positionY: 0.3, maxChars: 26, maxLines: 2,
  },
];

export function captionTemplate(id: string | null | undefined): CaptionTemplate {
  return CAPTION_TEMPLATES.find((t) => t.id === id) ?? CAPTION_TEMPLATES[0]!;
}

/** A template's style at an output size: sizes scale with the short edge. */
export function scaledStyle(template: CaptionTemplate, width: number, height: number): TextStyle {
  const k = Math.min(width, height) / 1080;
  const s = template.style;
  return { ...s, fontSize: Math.round(s.fontSize * k), strokeWidth: Math.round(s.strokeWidth * k * 10) / 10, shadow: Math.round((s.shadow ?? 0) * k) };
}

/**
 * Looks: a filter, a caption template and a transition for every cut, applied
 * to the edit in one step. Original combinations of the library's presets.
 */
export interface LookTemplate {
  id: string;
  name: string;
  description: string;
  filterPresetId: string | null;
  filterAmount: number;
  captionTemplateId: string;
  /** Transition put on every cut of the main track; null removes them. */
  transitionId: string | null;
  swatch: [string, string];
}

export const LOOK_TEMPLATES: readonly LookTemplate[] = [
  { id: 'golden-travel', name: 'Golden Travel', description: 'Warm sunlit grade, bold captions, whip pans.', filterPresetId: 'golden-hour', filterAmount: 0.8, captionTemplateId: 'bold-pop', transitionId: 'whip-pan', swatch: ['#f59e0b', '#ef4444'] },
  { id: 'cinema-night', name: 'Cinema Night', description: 'Teal and orange, classic captions, soft dissolves.', filterPresetId: 'teal-and-orange', filterAmount: 0.8, captionTemplateId: 'classic', transitionId: 'cross-dissolve', swatch: ['#0e7490', '#f97316'] },
  { id: 'neon-pulse', name: 'Neon Pulse', description: 'Neon colour, glowing captions, hard cuts.', filterPresetId: 'neon-night', filterAmount: 0.9, captionTemplateId: 'neon', transitionId: null, swatch: ['#a855f7', '#22d3ee'] },
  { id: 'clean-story', name: 'Clean Story', description: 'Natural colour, boxed captions, quick dips.', filterPresetId: 'clean', filterAmount: 1, captionTemplateId: 'boxed', transitionId: 'fade-black', swatch: ['#e5e7eb', '#64748b'] },
  { id: 'mono-film', name: 'Mono Film', description: 'Grainy black and white, typewriter captions.', filterPresetId: 'mono-film', filterAmount: 1, captionTemplateId: 'typewriter', transitionId: 'cross-dissolve', swatch: ['#111827', '#d1d5db'] },
  { id: 'karaoke-party', name: 'Karaoke Party', description: 'Vivid colour, karaoke captions, zoom cuts.', filterPresetId: 'vivid', filterAmount: 0.8, captionTemplateId: 'karaoke', transitionId: 'zoom', swatch: ['#ec4899', '#22d3ee'] },
];

/**
 * Ready-made titles for the Text library: a style, an animation and a place
 * in the frame. Sizes are for a 1080-pixel short edge, like caption templates.
 */
export interface TextPreset {
  id: string;
  name: string;
  sample: string;
  style: TextStyle;
  animation: TextAnimationId;
  /** Vertical position as a fraction of the frame height from the centre (negative is above). */
  positionY: number;
  durationSec: number;
}

export const TEXT_PRESETS: readonly TextPreset[] = [
  { id: 'headline', name: 'Headline', sample: 'BIG NEWS', style: { ...base, fontSize: 120, fontWeight: 900, uppercase: true, strokeColor: '#000000', strokeWidth: 8, letterSpacing: 2 }, animation: 'zoom-in', positionY: -0.25, durationSec: 3 },
  { id: 'subtitle', name: 'Subtitle', sample: 'A quiet morning', style: { ...base, fontSize: 56, fontWeight: 500, shadow: 8 }, animation: 'fade', positionY: 0.3, durationSec: 3 },
  { id: 'label', name: 'Label', sample: 'Day 1', style: { ...base, fontSize: 48, fontWeight: 700, color: '#0b0f1e', backgroundColor: '#facc15' }, animation: 'slide-left', positionY: -0.35, durationSec: 2.5 },
  { id: 'elegant', name: 'Elegant', sample: 'Golden hour', style: { ...base, fontFamily: 'Geist Serif', fontSize: 92, fontWeight: 400, letterSpacing: 4, shadow: 12 }, animation: 'blur-in', positionY: 0, durationSec: 3.5 },
  { id: 'pixel', name: 'Retro pixel', sample: 'LEVEL UP', style: { ...base, fontFamily: 'Geist Pixel', fontSize: 96, fontWeight: 500, color: '#4ade80', strokeColor: '#052e16', strokeWidth: 6 }, animation: 'bounce', positionY: -0.2, durationSec: 2.5 },
  { id: 'neon-sign', name: 'Neon sign', sample: 'open late', style: { ...base, fontSize: 104, fontWeight: 700, color: '#fdf4ff', highlightColor: '#e879f9', shadow: 34 }, animation: 'pulse', positionY: -0.1, durationSec: 3 },
  { id: 'quote', name: 'Quote', sample: '“Just go.”', style: { ...base, fontFamily: 'Geist Serif', fontSize: 72, fontWeight: 500, backgroundColor: 'rgba(0,0,0,0.6)' }, animation: 'rise', positionY: 0.1, durationSec: 3.5 },
  { id: 'impact', name: 'Impact', sample: 'WAIT FOR IT', style: { ...base, fontSize: 104, fontWeight: 900, uppercase: true, color: '#fde047', strokeColor: '#000000', strokeWidth: 10 }, animation: 'shake', positionY: 0, durationSec: 2 },
  { id: 'wave', name: 'Wave', sample: 'summer vibes', style: { ...base, fontSize: 88, fontWeight: 800, color: '#22d3ee', strokeColor: '#083344', strokeWidth: 6 }, animation: 'wave', positionY: -0.15, durationSec: 3 },
  { id: 'typed', name: 'Typed', sample: 'loading memories…', style: { ...base, fontFamily: 'Geist Mono', fontSize: 54, fontWeight: 600, backgroundColor: 'rgba(12,15,29,0.85)' }, animation: 'letters', positionY: 0.3, durationSec: 3.5 },
  { id: 'spin-badge', name: 'Spin badge', sample: 'NEW', style: { ...base, fontSize: 80, fontWeight: 900, color: '#ffffff', backgroundColor: '#ef4444' }, animation: 'spin', positionY: -0.3, durationSec: 2.5 },
  { id: 'story', name: 'Story', sample: 'and then it rained', style: { ...base, fontSize: 64, fontWeight: 600, shadow: 10 }, animation: 'words', positionY: 0.2, durationSec: 3 },
];

export function textPresetStyle(preset: TextPreset, width: number, height: number): TextStyle {
  const k = Math.min(width, height) / 1080;
  const s = preset.style;
  return { ...s, fontSize: Math.round(s.fontSize * k), strokeWidth: Math.round(s.strokeWidth * k * 10) / 10, shadow: Math.round((s.shadow ?? 0) * k), letterSpacing: Math.round((s.letterSpacing ?? 0) * k * 10) / 10 };
}
