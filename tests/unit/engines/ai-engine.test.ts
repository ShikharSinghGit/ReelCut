import { describe, expect, it } from 'vitest';
import {
  acceptShot,
  effectBudgetPer10s,
  favourQuality,
  findBestMoments,
  moreCinematic,
  moreEnergetic,
  planEdit,
  regenerateRange,
  rejectShot,
  replaceShot,
  restyle,
  STYLE_PROFILES,
  syncToBeats,
} from '@reelai/ai-engine';
import type { EditPlan, MediaClip, PlannerInput } from '@reelai/shared-types';
import { footage, makeClip, plannerInput, song } from '../../fixtures/plan';

const EPS = 1e-3;
const videoClips = (plan: EditPlan) => plan.timeline.tracks.find((t) => t.kind === 'video')!.clips as MediaClip[];

/** Structural invariants every plan must satisfy. */
function expectValidPlan(plan: EditPlan, input: PlannerInput) {
  const d = [...plan.decisions].sort((a, b) => a.start - b.start);
  expect(d[0]!.start).toBeCloseTo(0, 3);
  expect(d.at(-1)!.end).toBeCloseTo(plan.durationSec, 2);
  for (let i = 1; i < d.length; i++) expect(d[i]!.start).toBeCloseTo(d[i - 1]!.end, 3);
  const durations = new Map(input.videos.map((v) => [v.asset.id, v.analysis]));
  for (const x of d) {
    expect(x.end - x.start).toBeGreaterThan(0.2);
    expect(x.sourceEnd - x.sourceStart).toBeCloseTo((x.end - x.start) * x.speed, 2);
    const analysis = durations.get(x.mediaId)!;
    expect(x.sourceStart).toBeGreaterThanOrEqual(-EPS);
    expect(x.sourceEnd).toBeLessThanOrEqual(analysis.durationSec + EPS);
    // A shot never straddles a scene cut.
    expect(analysis.scenes.some((s) => s.time > x.sourceStart + EPS && s.time < x.sourceEnd - EPS)).toBe(false);
  }
  expect(videoClips(plan)).toHaveLength(d.length);
}

describe('planEdit', () => {
  const music = song('drop', 120, 40, 12);

  it('is deterministic for the same input', () => {
    const input = plannerInput(footage(4), music, { editingStyle: 'travel' });
    expect(planEdit(input)).toEqual(planEdit(input));
  });

  it('produces a gap-free timeline of whole-scene shots', () => {
    for (const style of ['cinematic', 'travel', 'action', 'portrait', 'smooth'] as const) {
      const input = plannerInput(footage(5), music, { editingStyle: style, targetDurationSec: 30 });
      expectValidPlan(planEdit(input), input);
    }
  });

  it('cuts on beats, and cuts exactly on the bass drop', () => {
    const input = plannerInput(footage(6), music, { editingStyle: 'travel', targetDurationSec: 30, aiIntensity: 0.7 });
    const plan = planEdit(input);
    const beats = music.beats.map((b) => b.time - plan.musicStart);
    const sections = music.sections.map((s) => s.start - plan.musicStart);
    const drop = music.events.find((e) => e.kind === 'bass-drop')!.time - plan.musicStart;
    const cuts = plan.decisions.map((d) => d.start).filter((t) => t > 0);
    expect(cuts.length).toBeGreaterThan(4);
    // Cuts in the beat-driven part land on beats; the quiet intro has no beats, so it can only cut at section changes.
    for (const cut of cuts.filter((c) => c >= drop - EPS)) {
      expect(beats.some((b) => Math.abs(b - cut) < 0.01) || sections.some((s) => Math.abs(s - cut) < 0.01)).toBe(true);
    }
    const onDrop = plan.decisions.find((d) => Math.abs(d.start - drop) < 0.01);
    expect(onDrop, 'a shot starts on the drop').toBeDefined();
    expect(onDrop!.reason).toMatch(/bass drop/);
  });

  it('places the drop flash and keeps effects within the budget', () => {
    const input = plannerInput(footage(6), music, { editingStyle: 'action', aiIntensity: 1, targetDurationSec: 30 });
    const plan = planEdit(input);
    const effects = videoClips(plan).flatMap((c) => c.effects.map((e) => ({ id: e.effectId, at: c.start + e.range!.start })));
    const drop = music.events.find((e) => e.kind === 'bass-drop')!.time - plan.musicStart;
    expect(effects.some((e) => e.id === 'flash' && Math.abs(e.at - drop) < 0.01)).toBe(true);
    const budget = effectBudgetPer10s(1, STYLE_PROFILES.action.effectAppetite);
    for (const e of effects) expect(effects.filter((o) => o.at <= e.at && o.at > e.at - 10).length).toBeLessThanOrEqual(budget);
    const none = planEdit(plannerInput(footage(6), music, { editingStyle: 'action', aiIntensity: 0 }));
    expect(videoClips(none).every((c) => c.effects.length === 0 && c.transitionIn === null)).toBe(true);
  });

  it('cuts faster for action than for cinematic', () => {
    const loop = song('loop', 120, 40);
    const action = planEdit(plannerInput(footage(8), loop, { editingStyle: 'action', targetDurationSec: 30 }));
    const cinematic = planEdit(plannerInput(footage(8), loop, { editingStyle: 'cinematic', targetDurationSec: 30 }));
    expect(action.decisions.length).toBeGreaterThan(cinematic.decisions.length * 2);
    expect(Math.min(...cinematic.decisions.slice(0, -1).map((d) => d.end - d.start))).toBeGreaterThanOrEqual(STYLE_PROFILES.cinematic.minShotSec * 0.9);
  });

  it('does not pick footage only because it moves a lot', () => {
    const blurryAction = makeClip('blurry', [{ length: 30, sharpness: 0.1, motion: 0.9, camera: 0.6 }]);
    const sharpAction = makeClip('sharp', [{ length: 30, sharpness: 0.85, motion: 0.5, camera: 0.2 }]);
    const plan = planEdit(plannerInput([blurryAction, sharpAction], song('loop'), { editingStyle: 'action', targetDurationSec: 20 }));
    const fromSharp = plan.decisions.filter((d) => d.mediaId === sharpAction.asset.id).length;
    expect(fromSharp / plan.decisions.length).toBeGreaterThan(0.7);
  });

  it('varies clips, avoids back-to-back repeats and never reuses footage when there is enough', () => {
    const input = plannerInput(footage(5, 4, 8), song('loop'), { editingStyle: 'travel', targetDurationSec: 30 });
    const plan = planEdit(input);
    const d = [...plan.decisions].sort((a, b) => a.start - b.start);
    for (let i = 1; i < d.length; i++) expect(d[i]!.mediaId).not.toBe(d[i - 1]!.mediaId);
    for (const a of d) for (const b of d) if (a !== b && a.mediaId === b.mediaId) expect(Math.min(a.sourceEnd, b.sourceEnd) - Math.max(a.sourceStart, b.sourceStart)).toBeLessThanOrEqual(0.05);
    expect(new Set(d.map((x) => x.mediaId)).size).toBe(5);
  });

  it('shortens the edit, with a warning, when footage runs out', () => {
    const plan = planEdit(plannerInput([makeClip('short', [{ length: 10 }])], song('loop'), { targetDurationSec: 30 }));
    expect(plan.durationSec).toBeLessThanOrEqual(10);
    expect(plan.warnings.join(' ')).toMatch(/only 0:10 of usable footage/);
  });

  it('works without music, using timed cuts and no music track', () => {
    const input = plannerInput(footage(3), null, { editingStyle: 'cinematic', targetDurationSec: 20 });
    const plan = planEdit(input);
    expectValidPlan(plan, input);
    expect(plan.durationSec).toBeCloseTo(20, 3);
    expect(plan.timeline.tracks.some((t) => t.kind === 'audio')).toBe(false);
    expect(videoClips(plan).every((c) => !c.muted)).toBe(true);
  });

  it('mutes clip audio under the music and adds beat, drop and section markers', () => {
    const plan = planEdit(plannerInput(footage(4), music, { targetDurationSec: 30 }));
    const audio = plan.timeline.tracks.find((t) => t.kind === 'audio')!.clips[0] as MediaClip;
    expect(audio.sourceStart).toBeCloseTo(plan.musicStart, 3);
    expect(audio.duration).toBeCloseTo(plan.durationSec, 3);
    expect(videoClips(plan).every((c) => c.muted)).toBe(true);
    const kinds = new Set(plan.timeline.markers.map((m) => m.kind));
    expect([...kinds]).toEqual(expect.arrayContaining(['beat', 'strong-beat', 'section']));
  });

  it('slows calm sections down only for footage that can take it', () => {
    const hfr = makeClip('hfr', [{ length: 20, motion: 0.15 }, { length: 20, motion: 0.15 }], 60);
    const plan = planEdit(plannerInput([hfr, ...footage(2)], music, { editingStyle: 'cinematic', aiIntensity: 0.6, targetDurationSec: 30 }));
    const calm = plan.decisions.filter((d) => d.start < 12 - plan.musicStart);
    expect(calm.some((d) => d.speed < 1)).toBe(true);
    for (const d of plan.decisions.filter((x) => x.speed < 1)) {
      expect(d.speed).toBe(d.mediaId === hfr.asset.id ? 0.5 : 0.75);
      expect(d.reason).toMatch(/slowed/i);
    }
  });

  it('runs fast on a large project', () => {
    const many = Array.from({ length: 50 }, (_, i) => makeClip(`m${i}`, Array.from({ length: 10 }, (_, k) => ({ length: 12, sharpness: 0.5 + ((i * 7 + k) % 5) / 10 }))));
    const started = performance.now();
    const plan = planEdit(plannerInput(many, song('loop', 128, 70), { editingStyle: 'action', targetDurationSec: 60, aiIntensity: 0.9 }));
    // A guard against slowdowns, not a benchmark: it alone takes 0.2–1 s, but the suite runs files in parallel.
    expect(performance.now() - started).toBeLessThan(4000);
    expect(plan.decisions.length).toBeGreaterThan(30);
  });
});

describe('review operations', () => {
  const music = song('drop', 120, 40, 12);
  const base = () => plannerInput(footage(5, 4, 8), music, { editingStyle: 'travel', targetDurationSec: 30 });

  it('reject excludes the footage and replans only that slot', () => {
    const input = base();
    const plan = planEdit(input);
    const victim = plan.decisions[3]!;
    const { plan: next, input: nextInput } = rejectShot(input, plan, victim.id);
    expectValidPlan(next, nextInput);
    expect(next.decisions.map((d) => d.id)).not.toContain(victim.id);
    for (const d of plan.decisions.filter((x) => x.id !== victim.id)) {
      expect(next.decisions.find((x) => x.id === d.id)).toMatchObject({ start: d.start, end: d.end, mediaId: d.mediaId, sourceStart: d.sourceStart });
    }
    const filler = next.decisions.filter((d) => d.start >= victim.start - EPS && d.end <= victim.end + EPS);
    expect(filler.length).toBeGreaterThan(0);
    for (const f of filler) expect(f.mediaId === victim.mediaId && Math.min(f.sourceEnd, victim.sourceEnd) - Math.max(f.sourceStart, victim.sourceStart) > 0.05).toBe(false);
    expect(nextInput.excludedSegments).toHaveLength(1);
  });

  it('replace swaps in an alternative, accepts it, and keeps the original as an alternative', () => {
    const input = base();
    const plan = planEdit(input);
    const target = plan.decisions.find((d) => d.alternatives.length > 0)!;
    const next = replaceShot(input, plan, target.id, 0);
    const swapped = next.decisions.find((d) => d.id === target.id)!;
    expect(swapped).toMatchObject({ mediaId: target.alternatives[0]!.mediaId, status: 'accepted', start: target.start, end: target.end });
    expect(swapped.alternatives[0]).toMatchObject({ mediaId: target.mediaId, sourceStart: target.sourceStart });
  });

  it('regenerating a range keeps shots outside it and accepted shots inside it', () => {
    const input = base();
    let plan = planEdit(input);
    const inside = plan.decisions.filter((d) => d.start >= 14 && d.end <= 24);
    plan = acceptShot(input, plan, inside[0]!.id);
    const { plan: next } = regenerateRange(input, plan, 14, 24);
    for (const d of plan.decisions.filter((x) => x.end <= 14 + EPS || x.start >= 24 - EPS || x.status === 'accepted')) {
      expect(next.decisions.find((x) => x.id === d.id)).toMatchObject({ start: d.start, mediaId: d.mediaId, sourceStart: d.sourceStart });
    }
    expect(next.decisions.some((d) => !plan.decisions.some((p) => p.id === d.id))).toBe(true);
  });

  it('restyle keeps accepted shots and re-plans the rest', () => {
    const input = base();
    let plan = planEdit(input);
    const keep = plan.decisions[1]!;
    plan = acceptShot(input, plan, keep.id);
    const { plan: next, input: nextInput } = restyle(input, plan, 'action');
    expect(nextInput.settings.editingStyle).toBe('action');
    expect(next.decisions.find((d) => d.id === keep.id)).toMatchObject({ start: keep.start, end: keep.end, mediaId: keep.mediaId, status: 'accepted' });
    expect(next.decisions.length).toBeGreaterThan(plan.decisions.length);
  });

  it('more energetic raises intensity and cuts faster; more cinematic does the opposite', () => {
    const input = plannerInput(footage(6, 4, 8), song('loop'), { editingStyle: 'travel', aiIntensity: 0.4, targetDurationSec: 30 });
    const plan = planEdit(input);
    const energetic = moreEnergetic(input, plan);
    expect(energetic.input.settings.aiIntensity).toBeCloseTo(0.6, 5);
    expect(energetic.plan.decisions.length).toBeGreaterThanOrEqual(plan.decisions.length);
    const cinematic = moreCinematic(input, plan);
    expect(cinematic.input.settings.editingStyle).toBe('cinematic');
    expect(cinematic.plan.decisions.length).toBeLessThan(plan.decisions.length);
  });

  it('favour quality prefers sharper footage', () => {
    const soft = makeClip('soft', [{ length: 40, sharpness: 0.45, motion: 0.35 }]);
    const crisp = makeClip('crisp', [{ length: 40, sharpness: 0.95, motion: 0.15 }]);
    const input = plannerInput([soft, crisp], song('loop'), { editingStyle: 'travel', targetDurationSec: 30 });
    const plan = planEdit(input);
    const better = favourQuality(input, plan);
    const share = (p: EditPlan) => p.decisions.filter((d) => d.mediaId === crisp.asset.id).length / p.decisions.length;
    expect(better.input.preferences.qualityBias).toBeGreaterThan(1);
    expect(share(better.plan)).toBeGreaterThanOrEqual(share(plan));
  });

  it('sync to beats moves stray cuts back onto beats', () => {
    const input = base();
    const plan = planEdit(input);
    const sorted = [...plan.decisions].sort((a, b) => a.start - b.start);
    const i = sorted.findIndex((d, k) => k > 0 && d.end - d.start > 0.6 && sorted[k - 1]!.end - sorted[k - 1]!.start > 0.6 && d.start > 12);
    expect(i).toBeGreaterThan(0);
    const nudged = sorted.map((d, k) => (k === i - 1 ? { ...d, end: d.end + 0.1, sourceEnd: d.sourceEnd + 0.1 * d.speed } : k === i ? { ...d, start: d.start + 0.1 } : d));
    const { plan: synced, moved } = syncToBeats(input, { ...plan, decisions: nudged });
    expect(moved).toBe(1);
    expect(synced.decisions.find((d) => d.id === sorted[i]!.id)!.start).toBeCloseTo(sorted[i]!.start, 3);
  });

  it('never uses rejected footage again', () => {
    let input = base();
    let plan = planEdit(input);
    for (let k = 0; k < 4; k++) ({ plan, input } = rejectShot(input, plan, plan.decisions[k]!.id));
    for (const d of plan.decisions) {
      for (const r of input.excludedSegments) {
        expect(d.mediaId === r.mediaId && Math.min(d.sourceEnd, r.end) - Math.max(d.sourceStart, r.start) > 0.05).toBe(false);
      }
    }
  });
});

describe('best moments', () => {
  it('ranks by the style and returns at most one moment per scene', () => {
    const calm = makeClip('calm', [{ length: 10, sharpness: 0.9, motion: 0.15, camera: 0.05 }]);
    const busy = makeClip('busy', [{ length: 10, sharpness: 0.9, motion: 0.7, camera: 0.3 }]);
    const cinematic = findBestMoments(plannerInput([calm, busy], null, { editingStyle: 'cinematic' }), 5);
    const action = findBestMoments(plannerInput([calm, busy], null, { editingStyle: 'action' }), 5);
    expect(cinematic[0]!.mediaId).toBe(calm.asset.id);
    expect(action[0]!.mediaId).toBe(busy.asset.id);
    expect(cinematic).toHaveLength(2);
  });
});
