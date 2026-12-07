import type { GradeKey, GradeParams } from './grade';

export const FILTER_CATEGORIES = [
  'Natural',
  'Warm',
  'Cool',
  'Cinematic',
  'Film',
  'Vintage',
  'Black & white',
  'Moody',
  'Vivid',
  'Pastel',
  'Portrait',
  'Food',
  'Landscape',
  'Night',
] as const;
export type FilterCategory = (typeof FILTER_CATEGORIES)[number];

export interface FilterPreset {
  id: string;
  name: string;
  category: FilterCategory;
  /** Offsets from neutral. The filter's amount scales them. */
  grade: Partial<GradeParams>;
}

const KEYS: Record<string, GradeKey> = {
  e: 'exposure',
  c: 'contrast',
  s: 'saturation',
  vb: 'vibrance',
  t: 'temperature',
  ti: 'tint',
  hl: 'highlights',
  sh: 'shadows',
  hue: 'hue',
  sth: 'shadowTintHue',
  sta: 'shadowTintAmount',
  hth: 'highlightTintHue',
  hta: 'highlightTintAmount',
  m: 'mono',
  f: 'fade',
  vg: 'vignette',
  gr: 'grain',
};

/**
 * Presets as compact strings: "c:0.1 s:-0.2" sets contrast and saturation.
 * Keys: e exposure, c contrast, s saturation, vb vibrance, t temperature, ti
 * tint, hl highlights, sh shadows, hue, sth/sta shadow tint hue/amount, hth/hta
 * highlight tint hue/amount, m mono, f fade, vg vignette, gr grain.
 * All are original combinations of the shared grade primitives.
 */
const TABLE: Record<FilterCategory, [string, string][]> = {
  Natural: [
    ['Clean', 'c:0.08 s:0.05 vb:0.1'],
    ['Crisp', 'c:0.18 hl:-0.1 sh:0.05 vb:0.15'],
    ['Bright', 'e:0.25 sh:0.15 hl:-0.1 vb:0.1'],
    ['Soft Light', 'c:-0.12 f:0.1 hl:-0.15'],
    ['Daylight', 't:0.08 vb:0.12 c:0.06'],
    ['True Colour', 'vb:0.2 c:0.05'],
    ['Clarity', 'c:0.22 sh:0.15 hl:-0.2 vb:0.08'],
    ['Matte Natural', 'f:0.25 c:-0.05 s:-0.05'],
  ],
  Warm: [
    ['Golden Hour', 't:0.35 ti:0.05 e:0.08 hta:0.25 hth:40 vb:0.1'],
    ['Sunkissed', 't:0.25 e:0.12 sh:0.1 s:0.08'],
    ['Honey', 't:0.3 hue:-5 s:0.1 c:0.06 f:0.08'],
    ['Amber', 't:0.45 s:-0.05 c:0.1 vg:0.2'],
    ['Desert', 't:0.3 s:-0.15 c:0.12 hta:0.2 hth:30'],
    ['Autumn', 't:0.25 hue:-10 s:0.15 vb:0.1 c:0.08'],
    ['Toasted', 't:0.35 e:-0.1 c:0.15 s:-0.1 vg:0.25'],
    ['Peach', 't:0.2 ti:0.1 f:0.12 e:0.1 s:-0.05'],
  ],
  Cool: [
    ['Arctic', 't:-0.35 e:0.1 s:-0.15 hl:0.05'],
    ['Frost', 't:-0.25 f:0.15 s:-0.2 e:0.08'],
    ['Blue Hour', 't:-0.3 ti:0.08 sth:220 sta:0.3 c:0.08'],
    ['Ocean', 't:-0.2 hue:5 vb:0.2 c:0.05'],
    ['Mint', 't:-0.1 ti:-0.12 f:0.1 s:-0.05'],
    ['Glacier', 't:-0.4 c:0.15 s:-0.25 hl:-0.1'],
    ['Steel', 't:-0.15 s:-0.4 c:0.18 vg:0.2'],
    ['Moonlight', 't:-0.35 e:-0.25 s:-0.3 c:0.1 vg:0.35'],
  ],
  Cinematic: [
    ['Teal & Orange', 'sth:190 sta:0.45 hth:30 hta:0.35 c:0.12 s:0.05'],
    ['Blockbuster', 'sth:195 sta:0.35 hth:35 hta:0.3 c:0.22 vg:0.25 sh:-0.05'],
    ['Noir Teal', 'sth:185 sta:0.5 s:-0.35 c:0.2 vg:0.35 e:-0.1'],
    ['Neo City', 'sth:280 sta:0.35 hth:190 hta:0.3 c:0.15 s:0.1'],
    ['Dunes', 't:0.3 s:-0.2 c:0.15 hta:0.3 hth:35 f:0.08'],
    ['Bleach Bypass', 's:-0.5 c:0.35 hl:-0.1 vg:0.2'],
    ['Summer Film', 't:0.15 f:0.15 hta:0.2 hth:50 vb:0.1'],
    ['Indie', 'f:0.2 s:-0.15 sth:200 sta:0.2 c:0.05'],
    ['Thriller', 't:-0.15 ti:-0.1 s:-0.25 c:0.25 vg:0.4 e:-0.1'],
    ['Epic', 'c:0.25 sh:0.1 hl:-0.25 vb:0.2 vg:0.25'],
  ],
  Film: [
    ['Film 100', 'c:0.1 s:0.05 gr:0.12 f:0.05'],
    ['Film 400', 'c:0.06 gr:0.25 f:0.1 t:0.05 vb:0.05'],
    ['Film 800', 'gr:0.4 f:0.12 c:0.08 s:-0.05'],
    ['Expired Film', 'hue:8 t:0.15 ti:0.1 f:0.25 gr:0.3 s:-0.1'],
    ['Cross Process', 'c:0.25 s:0.25 sth:170 sta:0.35 hth:60 hta:0.3'],
    ['Slide Film', 'c:0.2 s:0.25 vg:0.15 gr:0.1'],
    ['Cine Stock', 'sth:200 sta:0.25 hth:35 hta:0.2 gr:0.15 c:0.1'],
    ['Super 8', 't:0.25 f:0.22 gr:0.45 vg:0.45 s:-0.1'],
    ['Faded Print', 'f:0.4 s:-0.2 c:-0.1 t:0.08'],
    ['Pushed Film', 'c:0.35 gr:0.3 s:0.05 sh:-0.1'],
  ],
  Vintage: [
    ['Retro 70s', 't:0.3 hue:-8 f:0.2 s:-0.1 gr:0.15'],
    ['Instant', 't:0.12 ti:0.08 f:0.25 hl:-0.1 vg:0.2 c:-0.05'],
    ['Sepia', 'm:1 sth:30 sta:0.45 hth:40 hta:0.35 f:0.1'],
    ['Dusty', 'f:0.3 s:-0.3 t:0.12 gr:0.2'],
    ['Old Photo', 'm:0.7 t:0.25 f:0.3 vg:0.4 gr:0.25'],
    ['Postcard', 'vb:0.25 t:0.1 f:0.12 c:0.08'],
    ['Diner', 'hth:20 hta:0.3 sth:180 sta:0.2 f:0.15 s:0.1'],
    ['Washed', 'f:0.35 c:-0.15 e:0.1 s:-0.15'],
  ],
  'Black & white': [
    ['Mono', 'm:1'],
    ['Mono Contrast', 'm:1 c:0.35 vg:0.15'],
    ['Mono Soft', 'm:1 c:-0.15 f:0.15'],
    ['Mono Film', 'm:1 gr:0.35 c:0.12'],
    ['Silver', 'm:1 e:0.12 hl:-0.15 c:0.1'],
    ['Charcoal', 'm:1 e:-0.2 c:0.3 vg:0.35'],
    ['Ink', 'm:1 c:0.6 sh:-0.2'],
    ['Selenium', 'm:1 sth:280 sta:0.25 c:0.1'],
    ['Cyanotype', 'm:1 sth:215 sta:0.6 hth:200 hta:0.35'],
    ['Warm Mono', 'm:1 sth:35 sta:0.3 hth:45 hta:0.2'],
  ],
  Moody: [
    ['Moody', 'e:-0.15 s:-0.25 c:0.15 vg:0.3'],
    ['Dark Forest', 't:-0.05 ti:-0.12 e:-0.2 s:-0.15 sth:150 sta:0.25 vg:0.3'],
    ['Stormy', 't:-0.2 s:-0.35 c:0.2 e:-0.1'],
    ['Midnight', 't:-0.3 e:-0.35 c:0.15 vg:0.4 sth:230 sta:0.3'],
    ['Ember', 't:0.3 e:-0.2 c:0.2 sth:15 sta:0.3 vg:0.35'],
    ['Shadowland', 'e:-0.25 sh:-0.2 c:0.2 s:-0.1 vg:0.45'],
    ['Overcast', 's:-0.3 f:0.18 c:-0.05 t:-0.08'],
    ['Brooding', 's:-0.4 c:0.3 hl:-0.2 vg:0.35 t:-0.05'],
  ],
  Vivid: [
    ['Vivid', 's:0.25 vb:0.2 c:0.12'],
    ['Pop', 's:0.35 c:0.18 e:0.05'],
    ['Punch', 'c:0.3 vb:0.3 sh:-0.05'],
    ['Neon', 's:0.4 hue:-10 c:0.2 sth:290 sta:0.2'],
    ['Tropical', 's:0.3 t:0.1 hue:5 vb:0.2 e:0.08'],
    ['Candy', 's:0.35 ti:0.12 e:0.1 f:0.05'],
    ['Saturated', 's:0.5 c:0.1'],
    ['Electric', 's:0.3 t:-0.15 c:0.22 hth:190 hta:0.2'],
  ],
  Pastel: [
    ['Pastel', 'f:0.25 s:-0.15 e:0.15 c:-0.12'],
    ['Dreamy', 'f:0.2 e:0.15 hl:0.1 s:-0.05 hta:0.15 hth:320'],
    ['Cotton Candy', 'ti:0.15 t:-0.05 f:0.2 e:0.12 s:-0.05'],
    ['Blush', 'ti:0.12 t:0.08 f:0.15 e:0.08'],
    ['Lavender', 'sth:270 sta:0.3 hth:290 hta:0.15 f:0.15 s:-0.1'],
    ['Haze', 'f:0.35 e:0.12 c:-0.2 hta:0.1 hth:45'],
  ],
  Portrait: [
    ['Skin Soft', 'c:-0.08 t:0.08 hl:-0.12 f:0.06'],
    ['Glow', 'e:0.12 hl:0.1 f:0.08 t:0.06 vb:0.05'],
    ['Rosy', 'ti:0.08 t:0.08 vb:0.1'],
    ['Bronze', 't:0.25 c:0.12 s:0.05 sh:0.05'],
    ['Studio', 'c:0.12 hl:-0.1 sh:0.1 s:-0.05 vg:0.15'],
    ['Porcelain', 'e:0.1 s:-0.2 t:-0.05 f:0.1'],
  ],
  Food: [
    ['Fresh', 'vb:0.25 e:0.08 t:0.05 c:0.06'],
    ['Savoury', 't:0.2 c:0.15 s:0.1 vg:0.2'],
    ['Bakery', 't:0.25 e:0.1 f:0.1 hta:0.2 hth:40'],
    ['Juicy', 's:0.3 c:0.12 vb:0.15'],
  ],
  Landscape: [
    ['Green Valley', 'vb:0.25 hue:-6 ti:-0.05 c:0.08'],
    ['Alpine', 't:-0.1 c:0.15 vb:0.2 hl:-0.15'],
    ['Canyon', 't:0.25 c:0.18 s:0.1 hue:-6'],
    ['Lush', 's:0.2 ti:-0.1 vb:0.15'],
    ['Seaside', 't:-0.12 e:0.1 vb:0.2 f:0.06'],
    ['Sky Boost', 'hl:-0.3 vb:0.2 c:0.1 t:-0.05'],
  ],
  Night: [
    ['City Lights', 'c:0.2 vb:0.2 sth:220 sta:0.25 hth:35 hta:0.2'],
    ['Neon Night', 's:0.35 sth:280 sta:0.35 hth:190 hta:0.25 c:0.2'],
    ['Cyber', 'sth:300 sta:0.4 hth:180 hta:0.35 c:0.25 s:0.15 vg:0.25'],
    ['Sodium', 't:0.4 ti:0.05 s:-0.2 c:0.15'],
    ['Night Drive', 't:-0.2 e:-0.15 c:0.2 sth:230 sta:0.3 vg:0.3'],
    ['Starlight', 't:-0.25 e:-0.1 s:-0.15 hl:0.15 vg:0.3'],
  ],
};

function parse(spec: string): Partial<GradeParams> {
  const out: Partial<GradeParams> = {};
  for (const part of spec.trim().split(/\s+/)) {
    const [k, v] = part.split(':') as [string, string];
    const key = KEYS[k];
    if (!key) throw new Error(`Unknown grade key "${k}" in filter preset`);
    out[key] = Number(v);
  }
  return out;
}

const slug = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const FILTER_PRESETS: readonly FilterPreset[] = FILTER_CATEGORIES.flatMap((category) =>
  TABLE[category].map(([name, spec]) => ({ id: slug(name), name, category, grade: parse(spec) })),
);

const BY_ID = new Map(FILTER_PRESETS.map((p) => [p.id, p]));

export function filterPreset(id: string): FilterPreset | null {
  return BY_ID.get(id) ?? null;
}
