import type { ClipId, EffectInstanceId, MediaId, TrackId } from './ids';

/**
 * Editable timeline model. It is plain JSON (no class instances) so it can be
 * persisted, diffed for undo/redo and sent to workers. All times are in seconds.
 * Source media is referenced by id and never modified.
 */

export type Easing =
  | { type: 'linear' }
  | { type: 'ease-in' }
  | { type: 'ease-out' }
  | { type: 'ease-in-out' }
  | { type: 'cubic-bezier'; x1: number; y1: number; x2: number; y2: number }
  | { type: 'spring'; stiffness: number; damping: number }
  | { type: 'hold' };

export interface Keyframe {
  /** Time relative to the clip start. */
  time: number;
  value: number;
  /** Easing used from this keyframe to the next one. */
  easing: Easing;
}

/** A number that is either constant or animated by keyframes. */
export interface AnimatableNumber {
  value: number;
  keyframes: Keyframe[];
}

export interface Transform {
  /** Offset from the frame centre, in output pixels. */
  x: AnimatableNumber;
  y: AnimatableNumber;
  scale: AnimatableNumber;
  /** Degrees. */
  rotation: AnimatableNumber;
  opacity: AnimatableNumber;
  /** Crop insets, each a fraction (0 to 1) of the source size. */
  crop: { top: number; right: number; bottom: number; left: number };
}

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'lighten' | 'darken' | 'add';

export type EffectParamValue = number | string | boolean;

/** An applied filter or effect. effectId refers to a definition in the effects library. */
export interface EffectInstance {
  id: EffectInstanceId;
  effectId: string;
  enabled: boolean;
  /** 0 to 1. */
  intensity: AnimatableNumber;
  params: Record<string, EffectParamValue>;
  /** Clip-relative window. Null means the whole clip. */
  range: { start: number; end: number } | null;
}

export interface TransitionInstance {
  transitionId: string;
  /** Total length, including any hold. */
  durationSec: number;
  easing: Easing;
  /**
   * params.holdSec (number, optional): seconds the transition rests at its
   * midpoint, a pause between the two shots (black for "Dip to black").
   */
  params: Record<string, EffectParamValue>;
}

interface ClipBase {
  id: ClipId;
  /** Position on the timeline. */
  start: number;
  duration: number;
  transform: Transform;
  blendMode: BlendMode;
  effects: EffectInstance[];
  /** Transition into this clip from the previous clip on the same track. */
  transitionIn: TransitionInstance | null;
  /** Set when this clip was placed by the AI planner, so the user can review it. */
  aiDecisionId: string | null;
}

export interface MediaClip extends ClipBase {
  kind: 'media';
  mediaId: MediaId;
  /** Source in/out points. sourceEnd - sourceStart = duration * speed. */
  sourceStart: number;
  sourceEnd: number;
  speed: number;
  reversed: boolean;
  /** Linear gain, 1 = unchanged. */
  volume: AnimatableNumber;
  muted: boolean;
}

/** A spoken word in a caption, timed relative to the clip start. */
export interface CaptionWord {
  text: string;
  start: number;
  end: number;
}

export interface TextStyle {
  /** A bundled font family (see CAPTION_FONTS), so preview and export look the same. */
  fontFamily: string;
  /** Pixels at the project's output resolution. */
  fontSize: number;
  fontWeight: number;
  color: string;
  align: 'left' | 'center' | 'right';
  strokeColor: string | null;
  strokeWidth: number;
  /** Added in Phase 6; absent in older text clips. */
  backgroundColor?: string | null;
  /** Colour of the active (or already spoken) words, for animated captions. */
  highlightColor?: string | null;
  uppercase?: boolean;
  /** Soft shadow or glow radius in output pixels. */
  shadow?: number;
  /** Extra space between letters, in output pixels. */
  letterSpacing?: number;
  /** Line height as a multiple of the font size. Default 1.22. */
  lineHeight?: number;
  italic?: boolean;
}

export interface TextClip extends ClipBase {
  kind: 'text';
  text: string;
  style: TextStyle;
  /** How the text appears: none, fade, pop, karaoke, word-pop or typewriter. */
  animationPresetId: string | null;
  /** Caption template the style came from, for the UI. */
  templateId?: string | null;
  /** Word timings, for captions made from speech. */
  words?: CaptionWord[];
}

export interface StickerClip extends ClipBase {
  kind: 'sticker';
  /** A bundled, licence-cleared asset. */
  stickerId: string;
}

/** A clip that applies effects to everything on the tracks below it. */
export interface AdjustmentClip extends ClipBase {
  kind: 'adjustment';
}

export type Clip = MediaClip | TextClip | StickerClip | AdjustmentClip;

export type TrackKind = 'video' | 'audio' | 'text' | 'overlay' | 'effect';

export interface Track {
  id: TrackId;
  kind: TrackKind;
  name: string;
  hidden: boolean;
  locked: boolean;
  muted: boolean;
  /**
   * A magnetic track keeps its clips packed from time 0 with no gaps, like the
   * main track of a reels editor: trimming or deleting a clip closes the gap,
   * and dragging a clip reorders it. Other tracks position clips freely.
   * Optional because timelines saved before Phase 4 do not have it.
   */
  magnetic?: boolean;
  /** Sorted by start, with no overlaps. */
  clips: Clip[];
}

export type MarkerKind = 'beat' | 'strong-beat' | 'bass-drop' | 'section' | 'user';

export interface Marker {
  time: number;
  kind: MarkerKind;
  label: string | null;
}

export interface Timeline {
  /** Tracks render bottom to top: index 0 is the lowest layer. */
  tracks: Track[];
  markers: Marker[];
}

export function createEmptyTimeline(): Timeline {
  return { tracks: [], markers: [] };
}

export function constant(value: number): AnimatableNumber {
  return { value, keyframes: [] };
}

export function identityTransform(): Transform {
  return {
    x: constant(0),
    y: constant(0),
    scale: constant(1),
    rotation: constant(0),
    opacity: constant(1),
    crop: { top: 0, right: 0, bottom: 0, left: 0 },
  };
}
