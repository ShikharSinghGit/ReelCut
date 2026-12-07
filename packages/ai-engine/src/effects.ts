import { constant, type AudioAnalysis, type EditDecision, type EditingStyle, type EffectInstance, type EffectInstanceId, type TransitionInstance } from '@reelai/shared-types';
import { sectionAt } from './music';
import { CALM_SECTIONS, DEFAULT_RULES, ENERGETIC_SECTIONS, effectBudgetPer10s, type AudioVisualRule, type StyleProfile } from './styles';

export interface EffectContext {
  music: AudioAnalysis | null;
  musicStart: number;
  duration: number;
  style: EditingStyle;
  profile: StyleProfile;
  intensity: number;
  rules?: AudioVisualRule[];
}

/** Peaks in the high band (hats, cymbals, sibilance): local maxima above 0.85, at least 1 s apart. */
function highBandPeaks(music: AudioAnalysis): number[] {
  const { values, hopSec } = music.curves.highBand;
  const out: number[] = [];
  const minGap = Math.round(1 / hopSec);
  for (let i = 1; i < values.length - 1; i++) {
    const v = values[i]!;
    if (v > 0.85 && v >= values[i - 1]! && v >= values[i + 1]! && (out.length === 0 || i - out.at(-1)! >= minGap)) out.push(i);
  }
  return out.map((i) => i * hopSec);
}

/**
 * Places effects from musical events, in time order. Each rule observes its own
 * cooldown (shorter at higher intensity), effects are at least 0.25 s apart, and
 * the total in any 10 s window stays within the style's budget.
 */
export function placeEffects(decisions: EditDecision[], ctx: EffectContext): Map<string, EffectInstance[]> {
  const { music, musicStart, duration, style, profile, intensity } = ctx;
  const result = new Map<string, EffectInstance[]>(decisions.map((d) => [d.id, []]));
  if (!music || intensity <= 0) return result;
  const rules = (ctx.rules ?? DEFAULT_RULES).filter((r) => intensity >= r.minIntensity && (!r.styles || r.styles.includes(style)));
  const budget = effectBudgetPer10s(intensity, profile.effectAppetite);
  if (rules.length === 0 || budget === 0) return result;

  const toTimeline = (t: number) => t - musicStart;
  const inEdit = (t: number) => t >= 0 && t < duration - 0.1;
  const triggers: { time: number; rule: AudioVisualRule; order: number }[] = [];
  rules.forEach((rule, order) => {
    const times =
      rule.trigger === 'bass-drop'
        ? music.events.filter((e) => e.kind === 'bass-drop').map((e) => toTimeline(e.time))
        : rule.trigger === 'strong-beat'
          ? music.beats
              .filter((b) => b.isStrong && (!rule.sections || rule.sections.includes(sectionAt(music, b.time)?.kind ?? 'main')))
              .map((b) => toTimeline(b.time))
          : highBandPeaks(music).map(toTimeline);
    for (const time of times) if (inEdit(time)) triggers.push({ time, rule, order });
  });
  triggers.sort((a, b) => a.time - b.time || a.order - b.order);

  const lastUse = new Map<string, number>();
  const placed: number[] = [];
  const cooldownScale = 1.5 - intensity;
  for (const { time, rule } of triggers) {
    const last = lastUse.get(rule.id);
    if (last !== undefined && time - last < rule.cooldownSec * cooldownScale) continue;
    // Several rules may fire on the same drop (flash plus punch zoom). Otherwise keep effects apart.
    if (placed.some((p) => time - p > 0.01 && time - p < 0.25)) continue;
    if (placed.filter((p) => time - p < 10).length >= budget) continue;
    const decision = decisions.find((d) => time >= d.start - 1e-6 && time < d.end);
    if (!decision) continue;
    lastUse.set(rule.id, time);
    placed.push(time);
    result.get(decision.id)!.push({
      id: `fx-${rule.id}-${Math.round(time * 1000)}` as EffectInstanceId,
      effectId: rule.effectId,
      enabled: true,
      intensity: constant(Math.round(rule.strength * (0.5 + 0.5 * intensity) * 100) / 100),
      params: { trigger: rule.trigger },
      range: { start: time - decision.start, end: Math.min(decision.end, time + rule.durationSec) - decision.start },
    });
  }
  return result;
}

/**
 * Transition into each shot. Drops always hard-cut (the impact is the point).
 * Calm sections use the style's soft transition. Section changes in energetic
 * music use the style's energetic transition, if it has one. Everything else is a cut.
 */
export function chooseTransition(prev: EditDecision, cur: EditDecision, ctx: EffectContext): TransitionInstance | null {
  const { music, musicStart, profile, intensity } = ctx;
  if (intensity < 0.2) return null;
  const t = cur.start + musicStart;
  if (music?.events.some((e) => e.kind === 'bass-drop' && Math.abs(e.time - t) < 0.06)) return null;
  const section = sectionAt(music, t + 1e-3);
  const atSectionStart = !!music?.sections.some((s) => Math.abs(s.start - t) < 0.06);
  let id: string | null = null;
  if (section && CALM_SECTIONS.has(section.kind)) id = profile.calmTransition;
  else if (atSectionStart && section && ENERGETIC_SECTIONS.has(section.kind)) id = profile.energeticTransition;
  else if (!music) id = profile.calmTransition;
  if (!id) return null;
  const durationSec = Math.round(Math.min(profile.transitionSec, 0.25 * Math.min(prev.end - prev.start, cur.end - cur.start)) * 100) / 100;
  return { transitionId: id, durationSec, easing: { type: 'ease-in-out' }, params: {} };
}
