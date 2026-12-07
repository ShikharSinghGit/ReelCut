/**
 * Reel templates: a ready-made edit structure (shot lengths, transitions,
 * effects, titles and a look) that the user's own clips are poured into.
 * Every template is an original combination of the library's presets.
 */

export interface ReelSlot {
  /** Shot length in seconds. */
  duration: number;
  /** Transition into this shot from the previous one. Ignored on the first shot. */
  transition?: string | null;
  transitionSec?: number;
  /** Seconds the transition holds its midpoint, a pause between shots. */
  holdSec?: number;
  /** Effect ids added to the shot. */
  effects?: string[];
  /** A title shown over this shot, using a text preset. */
  text?: { content: string; presetId: string } | null;
}

export interface ReelTemplate {
  id: string;
  name: string;
  description: string;
  category: 'Trending' | 'Travel' | 'Story' | 'Promo' | 'Mood';
  swatch: [string, string];
  /** Whole-video filter, or null for none. */
  filterPresetId: string | null;
  filterAmount: number;
  slots: ReelSlot[];
}

const repeat = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));

export const REEL_TEMPLATES: readonly ReelTemplate[] = [
  {
    id: 'beat-drop', name: 'Beat Drop', category: 'Trending', swatch: ['#7c3aed', '#22d3ee'],
    description: 'Builds with quick cuts, then hits a flash on the drop.',
    filterPresetId: 'punch', filterAmount: 0.7,
    slots: [
      { duration: 1.6, text: { content: 'WAIT FOR IT', presetId: 'impact' }, effects: ['slow-zoom'] },
      ...repeat(4, () => ({ duration: 0.5, transition: null, effects: ['zoom-pulse'] })),
      { duration: 1.2, transition: 'flash-cut', transitionSec: 0.25, effects: ['flash', 'punch-zoom', 'shake'] },
      ...repeat(4, (i) => ({ duration: 0.8, transition: i % 2 ? 'zoom' : 'glitch-cut', transitionSec: 0.25, effects: ['rgb-split'] })),
      { duration: 2, transition: 'cross-dissolve', transitionSec: 0.4, effects: ['slow-zoom'] },
    ],
  },
  {
    id: 'travel-diary', name: 'Travel Diary', category: 'Travel', swatch: ['#f59e0b', '#ef4444'],
    description: 'Sunlit grade, whip pans and day labels.',
    filterPresetId: 'golden-hour', filterAmount: 0.8,
    slots: [
      { duration: 2.2, text: { content: 'Day 1', presetId: 'label' }, effects: ['ken-burns'] },
      { duration: 1.8, transition: 'whip-pan', transitionSec: 0.3 },
      { duration: 1.8, transition: 'whip-pan', transitionSec: 0.3, effects: ['drift'] },
      { duration: 2.2, transition: 'slide-left', transitionSec: 0.4, text: { content: 'Day 2', presetId: 'label' } },
      { duration: 1.8, transition: 'whip-pan', transitionSec: 0.3 },
      { duration: 2.6, transition: 'cross-dissolve', transitionSec: 0.6, effects: ['light-leak'], text: { content: 'Wish you were here', presetId: 'elegant' } },
    ],
  },
  {
    id: 'cinematic-story', name: 'Cinematic Story', category: 'Story', swatch: ['#0e7490', '#f97316'],
    description: 'Long, slow shots with soft dissolves and a serif title.',
    filterPresetId: 'teal-and-orange', filterAmount: 0.85,
    slots: [
      { duration: 4, text: { content: 'Chapter one', presetId: 'elegant' }, effects: ['slow-zoom', 'vignette'] },
      { duration: 3.5, transition: 'cross-dissolve', transitionSec: 0.9, effects: ['drift'] },
      { duration: 3.5, transition: 'blur-dissolve', transitionSec: 0.9, effects: ['slow-zoom'] },
      { duration: 4, transition: 'fade-black', transitionSec: 1.2, holdSec: 0.4, effects: ['ken-burns'] },
    ],
  },
  {
    id: 'before-after', name: 'Before / After', category: 'Promo', swatch: ['#64748b', '#ec4899'],
    description: 'Two halves with a flash reveal and labels.',
    filterPresetId: null, filterAmount: 0,
    slots: [
      { duration: 2.5, text: { content: 'Before', presetId: 'label' }, effects: ['black-white'] },
      { duration: 3, transition: 'flash-cut', transitionSec: 0.3, text: { content: 'After', presetId: 'headline' }, effects: ['colour-pop', 'punch-zoom'] },
    ],
  },
  {
    id: 'top-three', name: 'Top 3 Countdown', category: 'Trending', swatch: ['#ef4444', '#f59e0b'],
    description: 'Numbered reveals with spins between them.',
    filterPresetId: 'vivid', filterAmount: 0.7,
    slots: [
      { duration: 1.5, text: { content: 'My top 3', presetId: 'headline' } },
      { duration: 2.2, transition: 'spin', transitionSec: 0.45, text: { content: '3', presetId: 'spin-badge' }, effects: ['punch-zoom'] },
      { duration: 2.2, transition: 'spin', transitionSec: 0.45, text: { content: '2', presetId: 'spin-badge' }, effects: ['punch-zoom'] },
      { duration: 2.8, transition: 'spin', transitionSec: 0.45, text: { content: '1', presetId: 'spin-badge' }, effects: ['flash', 'punch-zoom'] },
    ],
  },
  {
    id: 'retro-tape', name: 'Retro Tape', category: 'Mood', swatch: ['#111827', '#4ade80'],
    description: 'VHS texture, glitch cuts and pixel titles.',
    filterPresetId: 'retro-70s', filterAmount: 0.7,
    slots: [
      { duration: 2, text: { content: 'REC ●', presetId: 'pixel' }, effects: ['vhs'] },
      ...repeat(4, () => ({ duration: 1.4, transition: 'glitch-cut', transitionSec: 0.3, effects: ['vhs'] })),
      { duration: 2, transition: 'pixelate', transitionSec: 0.5, effects: ['vhs'], text: { content: 'PLAY ▶', presetId: 'pixel' } },
    ],
  },
  {
    id: 'day-in-life', name: 'Day in My Life', category: 'Story', swatch: ['#0ea5e9', '#10b981'],
    description: 'Time-stamped moments that slide past.',
    filterPresetId: 'fresh', filterAmount: 0.7,
    slots: ['7:00 am', '9:30 am', '12:15 pm', '3:00 pm', '6:45 pm', '10:00 pm'].map((time, i) => ({
      duration: 1.8,
      transition: i ? 'slide-left' : null,
      transitionSec: 0.35,
      text: { content: time, presetId: 'typed' },
      effects: i % 2 ? ['drift'] : [],
    })),
  },
  {
    id: 'hype-montage', name: 'Hype Montage', category: 'Trending', swatch: ['#f43f5e', '#8b5cf6'],
    description: 'Rapid-fire shots with zooms, strobe and shake.',
    filterPresetId: 'electric', filterAmount: 0.7,
    slots: [
      { duration: 1.2, text: { content: "LET'S GO", presetId: 'impact' }, effects: ['strobe'] },
      ...repeat(10, (i) => ({ duration: 0.45, transition: i % 3 === 0 ? 'zoom' : null, transitionSec: 0.2, effects: [i % 2 ? 'punch-zoom' : 'shake'] })),
      { duration: 1.5, transition: 'flash-cut', transitionSec: 0.25, effects: ['heartbeat'] },
    ],
  },
  {
    id: 'soft-slow', name: 'Soft & Slow', category: 'Mood', swatch: ['#fbcfe8', '#a78bfa'],
    description: 'Dreamy glow, long blur dissolves with a pause between shots.',
    filterPresetId: 'dreamy', filterAmount: 0.8,
    slots: [
      { duration: 3.2, text: { content: 'slow down', presetId: 'elegant' }, effects: ['glow', 'drift'] },
      { duration: 3.2, transition: 'blur-dissolve', transitionSec: 1.2, holdSec: 0.3, effects: ['glow'] },
      { duration: 3.2, transition: 'light-fade', transitionSec: 1.2, effects: ['light-leak'] },
      { duration: 3.6, transition: 'fade-white', transitionSec: 1.2, holdSec: 0.4, effects: ['glow', 'slow-zoom'] },
    ],
  },
  {
    id: 'how-to', name: 'How-To Steps', category: 'Promo', swatch: ['#e5e7eb', '#3b82f6'],
    description: 'Numbered steps with clean labels and wipes.',
    filterPresetId: 'clean', filterAmount: 1,
    slots: [
      { duration: 1.8, text: { content: 'How to', presetId: 'headline' } },
      ...[1, 2, 3, 4].map((n) => ({ duration: 2.4, transition: 'wipe-left', transitionSec: 0.35, text: { content: `Step ${n}`, presetId: 'label' } })),
      { duration: 2, transition: 'circle-open', transitionSec: 0.5, text: { content: 'Done!', presetId: 'spin-badge' } },
    ],
  },
  {
    id: 'neon-nights', name: 'Neon Nights', category: 'Mood', swatch: ['#a855f7', '#22d3ee'],
    description: 'Night colour, neon glow and chroma hits on the cuts.',
    filterPresetId: 'neon-night', filterAmount: 0.85,
    slots: [
      { duration: 2.2, text: { content: 'after dark', presetId: 'neon-sign' }, effects: ['neon-glow'] },
      ...repeat(5, (i) => ({ duration: 1.3, transition: i % 2 ? 'doors' : 'diagonal-wipe', transitionSec: 0.35, effects: ['chroma-pulse', 'neon-glow'] })),
    ],
  },
  {
    id: 'summer-wave', name: 'Summer Wave', category: 'Travel', swatch: ['#22d3ee', '#facc15'],
    description: 'Bright colour, wavy title and slides up the frame.',
    filterPresetId: 'tropical', filterAmount: 0.8,
    slots: [
      { duration: 2.4, text: { content: 'summer vibes', presetId: 'wave' }, effects: ['colour-pop'] },
      ...repeat(4, () => ({ duration: 1.6, transition: 'slide-up', transitionSec: 0.35, effects: ['drift'] })),
      { duration: 2.2, transition: 'zoom-out', transitionSec: 0.5, effects: ['zoom-out'] },
    ],
  },
];

export function reelTemplate(id: string): ReelTemplate | null {
  return REEL_TEMPLATES.find((t) => t.id === id) ?? null;
}
