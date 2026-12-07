import {
  AppError,
  type EditDecision,
  type EditPlan,
  type EditingStyle,
  type PlannerInput,
  type ProjectSettings,
} from '@reelai/shared-types';
import { lockDecisions, planEdit } from './planner';
import { STYLE_PROFILES } from './styles';
import { buildTimeline } from './timeline';

/**
 * Review operations. Each takes the planner input (current settings, analyses,
 * exclusions) and the current plan, and returns a new plan. Nothing is mutated.
 * They are all built on one mechanism: lock the shots that must stay, then
 * re-plan the gaps.
 */

/** Rebuilds the timeline after decisions changed without re-planning (accept, replace). */
export function rebuild(input: PlannerInput, plan: EditPlan, decisions: EditDecision[]): EditPlan {
  const { settings, music } = input;
  const timeline = buildTimeline(decisions, {
    music,
    musicStart: plan.musicStart,
    duration: plan.durationSec,
    style: settings.editingStyle,
    profile: STYLE_PROFILES[settings.editingStyle],
    intensity: settings.aiIntensity,
    musicMediaId: music ? music.mediaId : null,
  });
  return { ...plan, decisions, timeline };
}

function find(plan: EditPlan, id: string): EditDecision {
  const decision = plan.decisions.find((d) => d.id === id);
  if (!decision) throw new AppError('not-found', 'That shot is no longer in the edit.');
  return decision;
}

/** Fixes the music position and length, so locked shots stay valid. */
function keepFrame(input: PlannerInput, plan: EditPlan): PlannerInput {
  return { ...input, musicStart: plan.musicStart, durationSec: plan.durationSec };
}

export function acceptShot(input: PlannerInput, plan: EditPlan, id: string): EditPlan {
  find(plan, id);
  return rebuild(input, plan, plan.decisions.map((d) => (d.id === id ? { ...d, status: 'accepted' } : d)));
}

export function acceptAll(input: PlannerInput, plan: EditPlan): EditPlan {
  return rebuild(input, plan, plan.decisions.map((d) => ({ ...d, status: 'accepted' })));
}

/**
 * Rejects a shot: its footage is excluded for good, and only its slot is
 * re-planned. Every other shot stays exactly where it is.
 */
export function rejectShot(input: PlannerInput, plan: EditPlan, id: string): { plan: EditPlan; input: PlannerInput } {
  const rejected = find(plan, id);
  const next: PlannerInput = {
    ...keepFrame(input, plan),
    excludedSegments: [...input.excludedSegments, { mediaId: rejected.mediaId, start: rejected.sourceStart, end: rejected.sourceEnd }],
    locked: lockDecisions(plan.decisions.filter((d) => d.id !== id)),
    seed: input.seed + 1,
  };
  return { plan: planEdit(next, { previous: plan.decisions }), input: next };
}

/** Swaps a shot for one of its alternatives, trimmed to the same slot. The choice counts as accepted. */
export function replaceShot(input: PlannerInput, plan: EditPlan, id: string, alternativeIndex: number): EditPlan {
  const current = find(plan, id);
  const alt = current.alternatives[alternativeIndex];
  if (!alt) throw new AppError('not-found', 'That alternative is no longer available.');
  const swapped: EditDecision = {
    ...current,
    mediaId: alt.mediaId,
    sourceStart: alt.sourceStart,
    sourceEnd: alt.sourceStart + (current.end - current.start) * alt.speed,
    speed: alt.speed,
    score: alt.score,
    reason: `Chosen by you. ${alt.reason}.`,
    status: 'accepted',
    // The replaced shot becomes an alternative, so the swap can be undone.
    alternatives: [
      { mediaId: current.mediaId, sourceStart: current.sourceStart, sourceEnd: current.sourceEnd, speed: current.speed, score: current.score, reason: 'The original AI choice' },
      ...current.alternatives.filter((_, i) => i !== alternativeIndex),
    ],
  };
  return rebuild(input, plan, plan.decisions.map((d) => (d.id === id ? swapped : d)));
}

/**
 * Re-plans the shots overlapping [from, to] with a new seed. Shots outside
 * the range, and accepted shots inside it, are kept.
 */
export function regenerateRange(input: PlannerInput, plan: EditPlan, from: number, to: number): { plan: EditPlan; input: PlannerInput } {
  const keep = plan.decisions.filter((d) => d.status === 'accepted' || d.end <= from + 1e-3 || d.start >= to - 1e-3);
  const next: PlannerInput = { ...keepFrame(input, plan), locked: lockDecisions(keep), seed: input.seed + 7919 };
  return { plan: planEdit(next, { previous: plan.decisions }), input: next };
}

/**
 * Re-plans with new settings (style, intensity, quality bias). Accepted shots
 * are kept. With none accepted, the music window is chosen again too.
 */
export function replanWith(input: PlannerInput, plan: EditPlan, settings: ProjectSettings, preferences = input.preferences): { plan: EditPlan; input: PlannerInput } {
  const accepted = plan.decisions.filter((d) => d.status === 'accepted');
  const base: PlannerInput = { ...input, settings, preferences, seed: input.seed + 104729 };
  const next: PlannerInput = accepted.length
    ? { ...base, musicStart: plan.musicStart, durationSec: plan.durationSec, locked: lockDecisions(accepted) }
    : { ...base, musicStart: null, durationSec: null, locked: [] };
  return { plan: planEdit(next, { previous: plan.decisions }), input: next };
}

export function restyle(input: PlannerInput, plan: EditPlan, style: EditingStyle) {
  return replanWith(input, plan, { ...input.settings, editingStyle: style });
}

/** Faster cutting and more effects, within the same style. */
export function moreEnergetic(input: PlannerInput, plan: EditPlan) {
  const s = input.settings;
  if (s.aiIntensity >= 1 && s.editingStyle === 'action') throw new AppError('unknown', 'The edit is already at maximum energy.');
  const aiIntensity = Math.min(1, Math.round((s.aiIntensity + 0.2) * 100) / 100);
  // Calm styles step up to travel pacing once intensity is maxed.
  const editingStyle = s.aiIntensity >= 1 && (s.editingStyle === 'cinematic' || s.editingStyle === 'smooth' || s.editingStyle === 'portrait') ? 'travel' : s.editingStyle;
  return replanWith(input, plan, { ...s, aiIntensity, editingStyle });
}

/** Longer, steadier shots, soft transitions and fewer effects. */
export function moreCinematic(input: PlannerInput, plan: EditPlan) {
  const s = input.settings;
  const aiIntensity = Math.max(0.2, Math.round((s.aiIntensity - (s.editingStyle === 'cinematic' ? 0.15 : 0)) * 100) / 100);
  return replanWith(input, plan, { ...s, editingStyle: 'cinematic', aiIntensity });
}

/** Weights sharpness and exposure more heavily, and re-plans the shots not yet accepted. */
export function favourQuality(input: PlannerInput, plan: EditPlan) {
  return replanWith(input, plan, input.settings, { ...input.preferences, qualityBias: Math.min(3, input.preferences.qualityBias + 0.6) });
}

/**
 * Moves every cut to the nearest beat (within half a beat), keeping each
 * shot's source start. Shots whose footage cannot stretch to the new length
 * keep their old cut. Returns the plan and how many cuts moved.
 */
export function syncToBeats(input: PlannerInput, plan: EditPlan): { plan: EditPlan; moved: number } {
  const music = input.music;
  if (!music || music.bpm === null) throw new AppError('unknown', 'Analyse music with a clear beat to sync cuts to it.');
  const beatSec = 60 / music.bpm;
  const beats = music.beats.map((b) => b.time - plan.musicStart).filter((t) => t > 0 && t < plan.durationSec);
  const durations = new Map(input.videos.map((v) => [v.asset.id, v.analysis.durationSec]));
  const sorted = [...plan.decisions].sort((a, b) => a.start - b.start);
  let moved = 0;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    const nearest = beats.reduce((best, t) => (Math.abs(t - cur.start) < Math.abs(best - cur.start) ? t : best), Infinity);
    const shift = nearest - cur.start;
    if (!Number.isFinite(nearest) || Math.abs(shift) < 0.01 || Math.abs(shift) > beatSec / 2) continue;
    const prevEnd = prev.sourceStart + (nearest - prev.start) * prev.speed;
    const curEnd = cur.sourceStart + (cur.end - nearest) * cur.speed;
    if (nearest - prev.start < 0.3 || cur.end - nearest < 0.3) continue;
    if (prevEnd > (durations.get(prev.mediaId) ?? 0) || curEnd > (durations.get(cur.mediaId) ?? 0)) continue;
    sorted[i - 1] = { ...prev, end: nearest, sourceEnd: prevEnd };
    sorted[i] = { ...cur, start: nearest, sourceEnd: curEnd };
    moved += 1;
  }
  return { plan: rebuild(input, plan, sorted), moved };
}
