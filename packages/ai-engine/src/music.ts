import type { AudioAnalysis, AudioSection, AudioSectionKind, Beat, EditingStyle } from '@reelai/shared-types';

/** Below this tempo confidence, cuts follow energy instead of beats. */
export const MIN_BEAT_CONFIDENCE = 0.3;

export function hasUsableBeats(music: AudioAnalysis | null): music is AudioAnalysis {
  return !!music && music.bpm !== null && music.bpmConfidence >= MIN_BEAT_CONFIDENCE && music.beats.length >= 4;
}

export function sectionAt(music: AudioAnalysis | null, time: number): AudioSection | null {
  if (!music) return null;
  return music.sections.find((s) => time >= s.start && time < s.end) ?? music.sections.at(-1) ?? null;
}

/** Mean section energy over [from, to], weighted by overlap. */
export function energyOver(music: AudioAnalysis, from: number, to: number): number {
  let sum = 0;
  let total = 0;
  for (const s of music.sections) {
    const overlap = Math.min(to, s.end) - Math.max(from, s.start);
    if (overlap > 0) {
      sum += s.energy * overlap;
      total += overlap;
    }
  }
  return total ? sum / total : 0;
}

export interface MusicWindow {
  start: number;
  duration: number;
  reason: string;
}

const CALM: ReadonlySet<AudioSectionKind> = new Set(['intro', 'quiet']);

/**
 * Picks which part of the song the edit uses. Candidates start at bar lines
 * and section starts. Scoring favours, in order:
 * - energy suited to the style;
 * - a bass drop landing in the first two-thirds (the payoff of a reel);
 * - not opening on a long quiet intro for energetic styles;
 * - ending on a downbeat.
 */
export function chooseMusicWindow(music: AudioAnalysis, targetSec: number, style: EditingStyle): MusicWindow {
  const duration = Math.min(targetSec, music.durationSec);
  const latest = music.durationSec - duration;
  const starts = new Set<number>([0]);
  for (const b of music.beats) if (b.barPosition === 1 && b.time <= latest) starts.add(b.time);
  for (const s of music.sections) if (s.start <= latest) starts.add(s.start);
  const drops = music.events.filter((e) => e.kind === 'bass-drop').map((e) => e.time);
  const energetic = style === 'action' || style === 'travel';

  let best: { start: number; score: number; reason: string } = { start: 0, score: -Infinity, reason: 'from the beginning of the song' };
  for (const start of [...starts].sort((a, b) => a - b)) {
    const end = start + duration;
    const energy = energyOver(music, start, end);
    let score = energetic ? energy : 0.5 + 0.5 * energy - 0.3 * Math.abs(energy - 0.6);
    let reason = `${Math.round(energy * 100)}% average energy`;

    const drop = drops.find((t) => t > start + duration * 0.1 && t < start + duration * 0.7);
    if (drop !== undefined) {
      score += style === 'cinematic' ? 0.3 : 0.2;
      reason = `includes the drop at ${drop.toFixed(1)} s`;
    }
    const opening = energyOver(music, start, start + duration * 0.25);
    const openingSection = sectionAt(music, start + 0.01);
    if (energetic && openingSection && CALM.has(openingSection.kind) && opening < 0.4) score -= 0.15;
    if (music.sections.some((s) => Math.abs(s.start - start) < 0.5)) score += 0.05;
    // Small preference for earlier windows, so near-ties stay stable and favour the song's own arc.
    score -= (start / Math.max(1, music.durationSec)) * 0.02;
    if (score > best.score + 1e-9) best = { start, score, reason };
  }

  // End on a downbeat (or failing that, a beat) without dropping below 85% of the target length.
  const endTarget = best.start + duration;
  const endBeat = lastBeatBefore(music.beats, endTarget, best.start + duration * 0.85);
  const end = endBeat ?? endTarget;
  return { start: best.start, duration: Math.max(0.5, end - best.start), reason: best.reason };
}

function lastBeatBefore(beats: Beat[], limit: number, floor: number): number | null {
  const inRange = beats.filter((b) => b.time <= limit + 1e-6 && b.time >= floor);
  const downbeat = inRange.filter((b) => b.barPosition === 1).at(-1);
  return (downbeat ?? inRange.at(-1))?.time ?? null;
}
