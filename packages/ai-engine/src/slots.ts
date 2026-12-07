import type { AudioAnalysis, AudioSectionKind, LockedShot } from '@reelai/shared-types';
import { hasUsableBeats, sectionAt } from './music';
import { SECTION_PACE, type StyleProfile } from './styles';

export type CutReason = 'start' | 'beat' | 'strong-beat' | 'drop' | 'section' | 'locked' | 'timed';

/** A stretch of timeline to fill with one shot. */
export interface Slot {
  start: number;
  end: number;
  /** Why the cut into this slot happens where it does. */
  cutIn: CutReason;
  section: AudioSectionKind;
  /** 0 to 1, from the music section. 0.5 without music. */
  energy: number;
  startsOnDrop: boolean;
}

export interface SlotContext {
  /** Edit length on the timeline. */
  duration: number;
  /** Music position at timeline 0. */
  musicStart: number;
  music: AudioAnalysis | null;
  profile: StyleProfile;
  intensity: number;
  locked: LockedShot[];
}

interface TimelineBeat {
  time: number;
  strong: boolean;
}

/** Intervals of [0, duration] not covered by locked shots. */
export function gaps(duration: number, locked: LockedShot[]): { start: number; end: number }[] {
  const sorted = [...locked].sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  let t = 0;
  for (const shot of sorted) {
    if (shot.start - t > 1e-3) out.push({ start: t, end: Math.min(shot.start, duration) });
    t = Math.max(t, shot.end);
  }
  if (duration - t > 1e-3) out.push({ start: t, end: duration });
  return out;
}

/**
 * Lays out cut points for the free stretches of the timeline. Shot length
 * comes from the style (in beats), the section's pace and the AI intensity.
 * Each cut then snaps to the best nearby beat (strong beats preferred), and
 * bass drops and section changes always get a cut. Without a usable beat,
 * cuts are timed from shot length alone.
 */
export function buildSlots(ctx: SlotContext): Slot[] {
  const { duration, musicStart, music, profile, intensity, locked } = ctx;
  const usable = hasUsableBeats(music);
  const beatSec = usable ? 60 / music.bpm! : 0.5;
  const beats: TimelineBeat[] = usable
    ? music.beats.map((b) => ({ time: b.time - musicStart, strong: b.isStrong })).filter((b) => b.time > 0 && b.time < duration)
    : [];
  const drops = music ? music.events.filter((e) => e.kind === 'bass-drop').map((e) => e.time - musicStart).filter((t) => t > 0 && t < duration) : [];
  const sectionStarts = music ? music.sections.map((s) => s.start - musicStart).filter((t) => t > 0 && t < duration) : [];
  const intensityPace = 1.5 - 0.9 * intensity;

  const slots: Slot[] = [];
  for (const gap of gaps(duration, locked)) {
    let t = gap.start;
    let cutIn: CutReason = gap.start === 0 ? 'start' : 'locked';
    while (gap.end - t > 1e-3) {
      const section = sectionAt(music, t + musicStart + 1e-3);
      const kind = section?.kind ?? 'main';
      const desired = clamp(profile.beatsPerShot * beatSec * SECTION_PACE[kind] * intensityPace, profile.minShotSec, profile.maxShotSec);
      const earliest = t + Math.min(profile.minShotSec, desired) * 0.6;
      const target = t + desired;

      let end: number;
      let cutOut: CutReason;
      const forced = [...drops.map((x) => ({ x, r: 'drop' as const })), ...sectionStarts.map((x) => ({ x, r: 'section' as const }))]
        .filter((c) => c.x > earliest && c.x <= target + desired * 0.5)
        .sort((a, b) => a.x - b.x)[0];
      if (forced) {
        end = forced.x;
        cutOut = forced.r;
      } else if (beats.length) {
        const window = beats.filter((b) => b.time >= t + profile.minShotSec * 0.9 && b.time <= t + profile.maxShotSec);
        const pick = window.reduce<{ b: TimelineBeat; cost: number } | null>((best, b) => {
          const cost = Math.abs(b.time - target) / beatSec - (b.strong ? 0.75 : 0);
          return !best || cost < best.cost ? { b, cost } : best;
        }, null);
        end = pick?.b.time ?? target;
        cutOut = pick ? (pick.b.strong ? 'strong-beat' : 'beat') : 'timed';
      } else {
        end = target;
        cutOut = 'timed';
      }
      // Fold a short remainder into this shot instead of leaving a flash frame.
      if (gap.end - end < profile.minShotSec * 0.6) {
        end = gap.end;
        cutOut = 'locked';
      }
      end = Math.min(end, gap.end);
      slots.push({
        start: t,
        end,
        cutIn,
        section: kind,
        energy: section?.energy ?? 0.5,
        startsOnDrop: drops.some((d) => Math.abs(d - t) < 0.05),
      });
      t = end;
      cutIn = cutOut;
    }
  }
  return slots;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
