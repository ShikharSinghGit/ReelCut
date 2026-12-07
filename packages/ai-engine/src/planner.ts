import {
  AppError,
  formatDuration,
  formatPrecise,
  type ClipId,
  type EditDecision,
  type EditPlan,
  type LockedShot,
  type PlannerInput,
  type ShotCandidate,
  type SourceRange,
} from '@reelai/shared-types';
import { chooseMusicWindow, hasUsableBeats } from './music';
import {
  describeWindow,
  featuresOver,
  isExcluded,
  overlaps,
  scenesOf,
  scoreWindow,
  sourceLabel,
  type MediaEntry,
  type Scene,
} from './scoring';
import { buildSlots, type Slot } from './slots';
import { CALM_SECTIONS, STYLE_PROFILES, type StyleProfile } from './styles';
import { buildTimeline } from './timeline';

export const PLANNER_VERSION = 1;
const MIN_SPEED = 0.5;
const ALTERNATIVES = 3;
/** Upper bound on variety penalties, so a clearly better shot always wins. */
const MAX_VARIETY_PENALTY = 0.35;

/** Small, fast, seedable PRNG (mulberry32). Used only to break near-ties. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Candidate extends ShotCandidate {
  scene: Scene;
  base: number;
  describe: string;
  stretched: boolean;
}

function mediaEntries(input: PlannerInput): MediaEntry[] {
  return input.videos.map(({ asset, analysis }) => ({
    asset,
    analysis,
    scenes: scenesOf(asset, analysis),
    fps: asset.metadata.kind === 'video' ? asset.metadata.fps : null,
  }));
}

/** Seconds of footage still available after rejected ranges. */
function usableFootage(entries: MediaEntry[], excluded: SourceRange[]): number {
  let total = 0;
  for (const e of entries) {
    total += e.analysis.durationSec;
    for (const r of excluded) if (r.mediaId === e.asset.id) total -= Math.max(0, Math.min(r.end, e.analysis.durationSec) - Math.max(0, r.start));
  }
  return Math.max(0, total);
}

function desiredSpeed(slot: Slot, entry: MediaEntry, profile: StyleProfile, intensity: number): number {
  const calm = CALM_SECTIONS.has(slot.section) || slot.energy < 0.35;
  if (!profile.slowMotion || !calm || intensity < 0.3) return 1;
  // True slow motion needs high-frame-rate footage. 30 fps footage is slowed only gently, to avoid judder.
  return entry.fps !== null && entry.fps >= 50 ? 0.5 : 0.75;
}

/**
 * Candidate windows for one slot: windows of the needed length stepped through
 * each scene (every half shot, at least 0.5 s apart), so a long take can supply
 * many non-overlapping shots.
 */
interface PlanCaches {
  /** Window features by media, start and length. Slot lengths repeat (they are beat-quantised), so hits are common. */
  features: Map<string, ReturnType<typeof featuresOver>>;
  /** Source ranges already placed, per media. */
  usedByMedia: Map<string, SourceRange[]>;
}

function candidatesFor(slot: Slot, entries: MediaEntry[], input: PlannerInput, profile: StyleProfile, caches: PlanCaches, allowReuse: boolean): Candidate[] {
  const length = slot.end - slot.start;
  const { qualityBias } = input.preferences;
  const out: Candidate[] = [];
  for (const entry of entries) {
    for (const scene of entry.scenes) {
      const sceneLen = scene.end - scene.start;
      let speed = desiredSpeed(slot, entry, profile, input.settings.aiIntensity);
      let stretched = false;
      if (sceneLen < length * speed) {
        if (sceneLen < length * MIN_SPEED) continue;
        speed = Math.floor((sceneLen / length) * 100) / 100;
        stretched = true;
      }
      const need = length * speed;
      const step = Math.max(0.5, need / 2);
      const positions = Math.max(1, Math.floor((sceneLen - need) / step) + 1);
      for (let p = 0; p < positions; p++) {
        const start = Math.min(scene.start + p * step, scene.end - need);
        const end = start + need;
        if (isExcluded(entry.asset.id, start, end, input.excludedSegments)) continue;
        const reused = (caches.usedByMedia.get(entry.asset.id) ?? []).some((u) => overlaps(u, { start, end }));
        if (reused && !allowReuse) continue;
        const featureKey = `${entry.asset.id}:${Math.round(start * 1000)}:${Math.round(need * 1000)}`;
        let features = caches.features.get(featureKey);
        if (!features) {
          features = featuresOver(scene.segments, start, end);
          caches.features.set(featureKey, features);
        }
        const base = scoreWindow(features, profile, slot.energy, qualityBias) - (reused ? 0.35 : 0) - (stretched ? 0.05 : 0);
        out.push({
          mediaId: entry.asset.id,
          sourceStart: Math.round(start * 1000) / 1000,
          sourceEnd: Math.round(end * 1000) / 1000,
          speed,
          score: base,
          base,
          reason: '',
          scene,
          describe: describeWindow(features, profile),
          stretched,
        });
      }
    }
  }
  return out;
}

function slotContext(slot: Slot, speed: number, music: PlannerInput['music']): string {
  const at = formatPrecise(slot.start);
  if (slot.startsOnDrop) return `Saved for the bass drop at ${at}`;
  const parts: string[] = [];
  if (slot.cutIn === 'strong-beat') parts.push(`cut on a strong beat at ${at}`);
  else if (slot.cutIn === 'beat') parts.push(`cut on the beat at ${at}`);
  else if (slot.cutIn === 'section') parts.push(`opens the ${slot.section} section at ${at}`);
  else if (slot.cutIn === 'start') parts.push('opening shot');
  if (speed < 1) parts.push(`slowed to ${Math.round(speed * 100)}% for the ${slot.section} part`);
  if (!music && parts.length === 0) parts.push(`timed cut at ${at}`);
  const text = parts.join(', ');
  return text ? text[0]!.toUpperCase() + text.slice(1) : `Placed at ${at}`;
}

export interface PlanOptions {
  /** Previous decisions, so locked shots keep their reasons and alternatives. */
  previous?: EditDecision[];
}

/**
 * Plans an edit. Deterministic: the same input always gives the same plan,
 * and the seed only breaks near-ties. Steps:
 * 1. Pick the music window and edit length (shortened if footage runs out).
 * 2. Lay out beat-synced slots in the gaps between locked shots.
 * 3. Fill slots in order of importance (drops first), choosing the best window
 *    for the style with variety penalties, never reusing footage if avoidable.
 * 4. Derive effects, transitions and the timeline.
 */
export function planEdit(input: PlannerInput, options: PlanOptions = {}): EditPlan {
  const { settings, music } = input;
  const profile = STYLE_PROFILES[settings.editingStyle];
  const intensity = settings.aiIntensity;
  const entries = mediaEntries(input).filter((e) => e.analysis.segments.length > 0);
  if (entries.length === 0) throw new AppError('invalid-project', 'Analyse at least one video clip before generating an edit.');
  const warnings: string[] = [];
  const rng = createRng(input.seed);

  // 1. Window and length.
  let musicStart = input.musicStart ?? 0;
  let duration = input.durationSec ?? settings.targetDurationSec;
  if (input.durationSec === null) {
    if (music) {
      const window = chooseMusicWindow(music, settings.targetDurationSec, settings.editingStyle);
      musicStart = input.musicStart ?? window.start;
      duration = window.duration;
      if (music.durationSec < settings.targetDurationSec) warnings.push(`The song is ${formatDuration(music.durationSec)}, shorter than the ${settings.targetDurationSec}s target, so the edit matches the song.`);
    }
    const footage = usableFootage(entries, input.excludedSegments);
    if (footage < duration) {
      duration = Math.max(1, footage * 0.95);
      warnings.push(`There is only ${formatDuration(footage)} of usable footage, so the edit is ${formatDuration(duration)} long. Add clips for a longer edit.`);
    }
  }
  if (music && !hasUsableBeats(music)) warnings.push('The music has no clear beat, so cuts follow the song’s energy instead of beats.');
  if (input.videos.length > entries.length) warnings.push(`${input.videos.length - entries.length} clip(s) could not be used because their analysis is empty.`);

  // 2. Slots.
  const locked = input.locked.filter((l) => l.end > 0 && l.start < duration);
  const slots = buildSlots({ duration, musicStart, music, profile, intensity, locked });

  // 3. Assignment.
  const caches: PlanCaches = { features: new Map(), usedByMedia: new Map() };
  const markUsed = (range: SourceRange) => {
    const list = caches.usedByMedia.get(range.mediaId) ?? [];
    list.push(range);
    caches.usedByMedia.set(range.mediaId, list);
  };
  for (const l of locked) markUsed({ mediaId: l.mediaId, start: l.sourceStart, end: l.sourceEnd });
  const mediaUse = new Map<string, number>();
  const sceneKey = (mediaId: string, start: number) => {
    const scene = entries.find((e) => e.asset.id === mediaId)?.scenes.find((s) => start >= s.start - 1e-6 && start < s.end);
    return `${mediaId}#${scene?.index ?? 0}`;
  };
  for (const l of locked) mediaUse.set(l.mediaId, (mediaUse.get(l.mediaId) ?? 0) + 1);
  const placed: { start: number; end: number; mediaId: string; scene: string; sourceStart: number; sourceEnd: number }[] = locked.map((l) => ({
    start: l.start,
    end: l.end,
    mediaId: l.mediaId,
    scene: sceneKey(l.mediaId, l.sourceStart),
    sourceStart: l.sourceStart,
    sourceEnd: l.sourceEnd,
  }));

  const placedByScene = new Map<string, typeof placed>();
  const indexPlaced = (p: (typeof placed)[number]) => placedByScene.set(p.scene, [...(placedByScene.get(p.scene) ?? []), p]);
  placed.forEach(indexPlaced);

  const importance = (s: Slot) => (s.startsOnDrop ? 2 : 0) + s.energy + (s.cutIn === 'strong-beat' ? 0.1 : 0);
  const order = slots.map((s, i) => i).sort((a, b) => importance(slots[b]!) - importance(slots[a]!) || slots[a]!.start - slots[b]!.start);
  const decisions = new Map<number, EditDecision>();
  let reusedFootage = false;
  let stretchedFootage = false;

  for (const i of order) {
    const slot = slots[i]!;
    let pool = candidatesFor(slot, entries, input, profile, caches, false);
    if (pool.length === 0) {
      pool = candidatesFor(slot, entries, input, profile, caches, true);
      if (pool.length) reusedFootage = true;
    }
    if (pool.length === 0) {
      warnings.push(`No clip is long enough for the shot at ${formatDuration(slot.start)}. Add longer clips or choose a faster style.`);
      continue;
    }
    // Variety can lower a score by at most MAX_VARIETY_PENALTY, so candidates further than that
    // below the leader can never win. Pruning them first is exact, and keeps large projects fast.
    pool.sort((a, b) => b.base - a.base);
    const floor = pool[0]!.base - MAX_VARIETY_PENALTY - 0.05;
    pool = pool.filter((c, i) => c.base >= floor || i < 40);
    const neighbours = placed.filter((p) => Math.abs(p.end - slot.start) < 1e-3 || Math.abs(p.start - slot.end) < 1e-3);
    for (const c of pool) {
      const key = `${c.mediaId}#${c.scene.index}`;
      // Variety decides between comparable shots. It is capped, so it never outweighs a large quality gap.
      let variety = 0;
      if (neighbours.some((n) => n.mediaId === c.mediaId)) variety += 0.2;
      if (neighbours.some((n) => n.scene === key)) variety += 0.1;
      // Nearby moments of the same take look repetitive. Distant moments of a long take are fine.
      let proximity = 0;
      for (const p of placedByScene.get(key) ?? []) {
        const gap = Math.max(0, Math.max(p.sourceStart, c.sourceStart) - Math.min(p.sourceEnd, c.sourceEnd));
        proximity += 0.15 * Math.exp(-gap / 3);
      }
      variety += Math.min(0.3, proximity);
      variety += profile.variety * 0.1 * (mediaUse.get(c.mediaId) ?? 0);
      let score = c.base - Math.min(MAX_VARIETY_PENALTY, variety);
      score += (rng() - 0.5) * 0.04;
      c.score = score;
    }
    pool.sort((a, b) => b.score - a.score);
    const best = pool[0]!;
    const entry = entries.find((e) => e.asset.id === best.mediaId)!;
    if (best.stretched) stretchedFootage = true;

    // Runners-up from other scenes, so "Replace" offers real alternatives.
    const alternatives: ShotCandidate[] = [];
    const scenesSeen = new Set([`${best.mediaId}#${best.scene.index}`]);
    for (const c of pool.slice(1)) {
      const key = `${c.mediaId}#${c.scene.index}`;
      if (scenesSeen.has(key)) continue;
      scenesSeen.add(key);
      const altEntry = entries.find((e) => e.asset.id === c.mediaId)!;
      alternatives.push({
        mediaId: c.mediaId,
        sourceStart: c.sourceStart,
        sourceEnd: c.sourceEnd,
        speed: c.speed,
        // Shown to the user as quality for the style. Variety penalties only affect ranking.
        score: Math.round(Math.max(0, c.base) * 100) / 100,
        reason: `${capitalise(c.describe)}: ${sourceLabel(altEntry.asset, c.sourceStart, c.sourceEnd)}`,
      });
      if (alternatives.length === ALTERNATIVES) break;
    }

    const id = `ai-${(input.seed >>> 0).toString(36)}-${Math.round(slot.start * 1000)}`;
    const rank = pool.length > 1 ? ` Best of ${pool.length} candidates.` : '';
    decisions.set(i, {
      id,
      clipId: `clip-${id}` as ClipId,
      start: Math.round(slot.start * 1000) / 1000,
      end: Math.round(slot.end * 1000) / 1000,
      mediaId: best.mediaId,
      sourceStart: best.sourceStart,
      sourceEnd: best.sourceEnd,
      speed: best.speed,
      score: Math.round(Math.max(0, best.base) * 100) / 100,
      reason: `${capitalise(best.describe)}: ${sourceLabel(entry.asset, best.sourceStart, best.sourceEnd)}. ${slotContext(slot, best.speed, music)}.${rank}`,
      status: 'proposed',
      alternatives,
    });
    markUsed({ mediaId: best.mediaId, start: best.sourceStart, end: best.sourceEnd });
    const key = `${best.mediaId}#${best.scene.index}`;
    mediaUse.set(best.mediaId, (mediaUse.get(best.mediaId) ?? 0) + 1);
    const entryPlaced = { start: slot.start, end: slot.end, mediaId: best.mediaId, scene: key, sourceStart: best.sourceStart, sourceEnd: best.sourceEnd };
    placed.push(entryPlaced);
    indexPlaced(entryPlaced);
  }
  if (reusedFootage) warnings.push('Some footage appears more than once because the clips ran out. Add clips for more variety.');
  if (stretchedFootage) warnings.push('Some short shots were slowed down to fill their slot.');

  // Locked shots keep their identity, reason and alternatives.
  const previous = new Map((options.previous ?? []).map((d) => [d.id, d]));
  const lockedDecisions = locked.map((l): EditDecision => {
    const prior = previous.get(l.decisionId);
    return {
      id: l.decisionId,
      clipId: prior?.clipId ?? (`clip-${l.decisionId}` as ClipId),
      start: l.start,
      end: Math.min(l.end, duration),
      mediaId: l.mediaId,
      sourceStart: l.sourceStart,
      sourceEnd: l.sourceEnd,
      speed: l.speed,
      score: prior?.score ?? 0,
      reason: prior?.reason ?? 'Kept from the previous edit.',
      status: l.status,
      alternatives: prior?.alternatives ?? [],
    };
  });
  const all = [...lockedDecisions, ...decisions.values()].sort((a, b) => a.start - b.start);

  // 4. Timeline.
  const timeline = buildTimeline(all, {
    music,
    musicStart,
    duration,
    style: settings.editingStyle,
    profile,
    intensity,
    musicMediaId: music ? music.mediaId : null,
  });
  return { timeline, decisions: all, musicStart, durationSec: Math.round(duration * 1000) / 1000, warnings };
}

const capitalise = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** Converts decisions to locked shots (used by the review operations). */
export function lockDecisions(decisions: EditDecision[]): LockedShot[] {
  return decisions.map((d) => ({
    decisionId: d.id,
    status: d.status,
    start: d.start,
    end: d.end,
    mediaId: d.mediaId,
    sourceStart: d.sourceStart,
    sourceEnd: d.sourceEnd,
    speed: d.speed,
  }));
}
