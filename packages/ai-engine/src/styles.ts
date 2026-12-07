import type { AudioSectionKind, EditingStyle } from '@reelai/shared-types';

/**
 * Transitions and effects the planner may place. These ids are the contract
 * with the effects library (Phase 4), which renders them. The planner only
 * decides where they go.
 */
export const TRANSITIONS = {
  'cross-dissolve': 'Cross dissolve',
  'whip-pan': 'Whip pan',
  zoom: 'Zoom',
} as const;
export type TransitionId = keyof typeof TRANSITIONS;

export const EFFECTS = {
  flash: 'Flash',
  'punch-zoom': 'Punch zoom',
  'zoom-pulse': 'Zoom pulse',
  'rgb-split': 'RGB split',
} as const;
export type EffectId = keyof typeof EFFECTS;

export interface FeatureWeights {
  sharpness: number;
  /** 1 − camera motion */
  stability: number;
  /** How close subject motion is to the style's target */
  motion: number;
  /** Well-exposed: neither dark nor blown out */
  exposure: number;
  /** Subject near the frame centre */
  subject: number;
}

export interface StyleProfile {
  /** Shot length in beats for a 'main' section at intensity 0.5. */
  beatsPerShot: number;
  minShotSec: number;
  maxShotSec: number;
  weights: FeatureWeights;
  /** Preferred subject motion, 0 to 1. Motion is scored by closeness, so more is not always better. */
  motionTarget: number;
  /** Slow motion in low-energy sections. */
  slowMotion: boolean;
  calmTransition: TransitionId | null;
  energeticTransition: TransitionId | null;
  transitionSec: number;
  /** Scales the effect budget. */
  effectAppetite: number;
  /** Penalty weight for reusing the same clip, which drives variety. */
  variety: number;
}

export const STYLE_PROFILES: Record<EditingStyle, StyleProfile> = {
  cinematic: {
    beatsPerShot: 8, minShotSec: 1.5, maxShotSec: 6,
    weights: { sharpness: 0.3, stability: 0.3, motion: 0.1, exposure: 0.15, subject: 0.15 },
    motionTarget: 0.2, slowMotion: true, calmTransition: 'cross-dissolve', energeticTransition: null, transitionSec: 0.6, effectAppetite: 0.4, variety: 0.15,
  },
  travel: {
    beatsPerShot: 4, minShotSec: 0.8, maxShotSec: 4,
    weights: { sharpness: 0.3, stability: 0.2, motion: 0.15, exposure: 0.25, subject: 0.1 },
    motionTarget: 0.35, slowMotion: true, calmTransition: 'cross-dissolve', energeticTransition: 'whip-pan', transitionSec: 0.35, effectAppetite: 0.6, variety: 0.35,
  },
  action: {
    beatsPerShot: 2, minShotSec: 0.4, maxShotSec: 2.5,
    weights: { sharpness: 0.2, stability: 0.1, motion: 0.45, exposure: 0.1, subject: 0.15 },
    motionTarget: 0.6, slowMotion: false, calmTransition: null, energeticTransition: 'zoom', transitionSec: 0.25, effectAppetite: 1, variety: 0.25,
  },
  portrait: {
    beatsPerShot: 6, minShotSec: 1.2, maxShotSec: 5,
    weights: { sharpness: 0.3, stability: 0.25, motion: 0.1, exposure: 0.15, subject: 0.2 },
    motionTarget: 0.15, slowMotion: true, calmTransition: 'cross-dissolve', energeticTransition: null, transitionSec: 0.5, effectAppetite: 0.35, variety: 0.2,
  },
  smooth: {
    beatsPerShot: 6, minShotSec: 1.5, maxShotSec: 6,
    weights: { sharpness: 0.3, stability: 0.4, motion: 0.1, exposure: 0.2, subject: 0 },
    motionTarget: 0.15, slowMotion: true, calmTransition: 'cross-dissolve', energeticTransition: 'cross-dissolve', transitionSec: 0.5, effectAppetite: 0.25, variety: 0.2,
  },
};

/** Shot-length multiplier per section: faster cutting where the music is intense. */
export const SECTION_PACE: Record<AudioSectionKind, number> = {
  drop: 0.5,
  high: 0.6,
  'build-up': 0.75,
  main: 1,
  quiet: 1.5,
  intro: 1.5,
  outro: 1.5,
};

export const CALM_SECTIONS: ReadonlySet<AudioSectionKind> = new Set(['quiet', 'intro', 'outro']);
export const ENERGETIC_SECTIONS: ReadonlySet<AudioSectionKind> = new Set(['drop', 'high']);

export interface AudioVisualRule {
  id: string;
  trigger: 'bass-drop' | 'strong-beat' | 'high-band-peak';
  effectId: EffectId;
  durationSec: number;
  /** Effect strength at AI intensity 1. Scales down with intensity. */
  strength: number;
  /** Minimum seconds between uses of this rule. Shortened at high intensity. */
  cooldownSec: number;
  /** The rule is skipped below this AI intensity. */
  minIntensity: number;
  /** Styles the rule applies to. Null means all. */
  styles: EditingStyle[] | null;
  /** For strong beats: only inside these sections. */
  sections?: AudioSectionKind[];
}

/**
 * Audio-to-visual mapping. Each rule has a cooldown, and a global budget caps
 * effects per 10 s, so a busy track does not turn into strobing.
 */
export const DEFAULT_RULES: AudioVisualRule[] = [
  { id: 'drop-flash', trigger: 'bass-drop', effectId: 'flash', durationSec: 0.12, strength: 0.8, cooldownSec: 4, minIntensity: 0.2, styles: null },
  { id: 'drop-punch', trigger: 'bass-drop', effectId: 'punch-zoom', durationSec: 0.35, strength: 0.7, cooldownSec: 4, minIntensity: 0.3, styles: null },
  { id: 'beat-pulse', trigger: 'strong-beat', effectId: 'zoom-pulse', durationSec: 0.2, strength: 0.4, cooldownSec: 2, minIntensity: 0.5, styles: ['action', 'travel'], sections: ['drop', 'high'] },
  { id: 'hats-split', trigger: 'high-band-peak', effectId: 'rgb-split', durationSec: 0.15, strength: 0.5, cooldownSec: 6, minIntensity: 0.65, styles: ['action'] },
];

/** Most effects allowed in any 10 s window. */
export function effectBudgetPer10s(intensity: number, appetite: number): number {
  return Math.round((1 + 5 * intensity) * appetite);
}
