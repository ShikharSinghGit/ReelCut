'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { AlignCenter, AlignLeft, AlignRight, Copy, Diamond, Film, Music2, RotateCcw, Scissors, SlidersHorizontal, Smile, Trash2, Type, X } from 'lucide-react';
import { keyframeAt } from '@reelai/animation-engine';
import {
  ADJUST_CONTROLS,
  ADJUST_EFFECT_ID,
  EFFECT_CATEGORIES,
  EFFECT_DEFINITIONS,
  effectDefinition,
  FILTER_CATEGORIES,
  FILTER_EFFECT_ID,
  FILTER_PRESETS,
  TRANSITION_DEFINITIONS,
  CAPTION_FONTS,
  CAPTION_TEMPLATES,
  TEXT_ANIMATIONS,
  WORD_TIMED_ANIMATIONS,
  captionTemplate,
  scaledStyle,
} from '@reelai/effects-library';
import { STICKER_DEFINITIONS, stickerDefinition } from '@reelai/render-engine';
import { formatPrecise, outputDimensions, type AnimatableNumber, type BlendMode, type Clip, type TextClip } from '@reelai/shared-types';
import {
  addEffect,
  adjacentPrevious,
  clipAdjustments,
  clipFilter,
  findClip,
  holdOf,
  maxTransitionSec,
  setSticker,
  setVolumeFades,
  volumeFades,
  MAX_SPEED,
  MIN_SPEED,
  propertyValue,
  removeEffect,
  resetClipProperty,
  setAdjustments,
  setClipFlags,
  setClipProperty,
  setClipSpeed,
  setFilter,
  setTransition,
  toggleClipKeyframe,
  trimClip,
  updateEffect,
  updateText,
  moveClip,
  type AnimatableProperty,
} from '@reelai/timeline-engine';
import { Button } from '@/components/ui/button';
import { fieldBase } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import { usePlayhead } from '@/hooks/use-playhead';
import { cn } from '@/lib/cn';
import { deleteSelected, duplicateSelected, splitAtPlayhead } from './editor-actions';
import { useEditor, useEditorContext } from './editor-context';

function Group({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="space-y-2.5 border-b border-line px-3 py-3" aria-label={title}>
      <div className="flex items-center justify-between">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

function NumberField({ label, value, step, min, max, disabled, hint, onCommit }: { label: string; value: number; step: number; min?: number; max?: number; disabled?: boolean; hint?: string; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Number(draft);
    setDraft(null);
    if (Number.isFinite(v)) onCommit(v);
  };
  return (
    <label className="block space-y-1">
      <span className="text-2xs text-fg-subtle">{label}</span>
      <input
        type="number"
        className={cn(fieldBase, 'h-7 font-mono text-xs')}
        value={draft ?? String(Math.round(value * 1000) / 1000)}
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        title={hint}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setDraft(null);
        }}
      />
    </label>
  );
}

interface PropRowProps {
  label: string;
  clip: Clip;
  prop: AnimatableProperty;
  animatable: AnimatableNumber;
  local: number;
  min: number;
  max: number;
  step: number;
  /** Converts the stored value to the slider's display units and back. */
  scale?: number;
  unit?: string;
}

/** A slider for an animatable property, with a keyframe toggle at the playhead. */
function PropRow({ label, clip, prop, animatable, local, min, max, step, scale = 1, unit = '' }: PropRowProps) {
  const { store } = useEditorContext();
  const value = propertyValue(clip, prop, local) * scale;
  const animated = animatable.keyframes.length > 0;
  const atKey = keyframeAt(animatable, local) !== null;
  return (
    <div className="grid grid-cols-[72px_minmax(0,1fr)_52px_24px] items-center gap-2">
      <span className="text-2xs text-fg-muted">{label}</span>
      <Slider
        label={label}
        value={Math.min(max, Math.max(min, value))}
        min={min}
        max={max}
        step={step}
        valueText={`${Math.round(value * 10) / 10}${unit}`}
        onChange={(v) => store.getState().apply(`Change ${label.toLowerCase()}`, (tl) => setClipProperty(tl, clip.id, prop, v / scale, local), `${clip.id}:${prop}`)}
      />
      <span className="text-right font-mono text-2xs text-fg">{Math.round(value * 10) / 10}{unit}</span>
      <button
        type="button"
        aria-label={`${atKey ? 'Remove' : 'Add'} ${label.toLowerCase()} keyframe at ${formatPrecise(clip.start + local)}`}
        aria-pressed={atKey}
        title={animated ? 'Keyframed. Click to add or remove a keyframe here.' : 'Add a keyframe to animate this'}
        onClick={() => store.getState().apply(atKey ? 'Remove keyframe' : 'Add keyframe', (tl) => toggleClipKeyframe(tl, clip.id, prop, local))}
        className={cn('flex size-6 items-center justify-center rounded-xs hover:bg-panel-3', atKey ? 'text-cyan' : animated ? 'text-cyan/60' : 'text-fg-subtle')}
      >
        <Diamond className={cn('size-3', atKey && 'fill-current')} />
      </button>
    </div>
  );
}

/** Colour value for an <input type="color">, which needs #rrggbb. */
function hex(c: string | null | undefined, fallback: string): string {
  if (!c) return fallback;
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return `#${[...c.slice(1)].map((x) => x + x).join('')}`;
  const m = c.match(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
  return m ? `#${[m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}` : fallback;
}

function TextGroup({ clip }: { clip: TextClip }) {
  const { store, project } = useEditorContext();
  const apply = store.getState().apply;
  const out = outputDimensions(project.settings.aspectRatio, project.settings.resolution);
  const style = clip.style;
  const setStyle = (label: string, patch: Partial<TextClip['style']>, key?: string) => apply(label, (tl) => updateText(tl, clip.id, { style: patch }), key);
  return (
    <Group title={clip.words?.length ? 'Caption' : 'Text'}>
      <label className="block space-y-1">
        <span className="text-2xs text-fg-subtle">Text</span>
        <textarea
          key={clip.text}
          defaultValue={clip.text}
          rows={2}
          className={cn(fieldBase, 'h-auto py-1.5 text-xs')}
          onBlur={(e) => e.target.value.trim() && e.target.value !== clip.text && apply('Edit text', (tl) => updateText(tl, clip.id, { text: e.target.value.trim() }))}
        />
      </label>
      {clip.words?.length ? <p className="text-2xs text-fg-subtle">Word timings follow the speech. Keeping the same number of words keeps them.</p> : null}
      <div className="grid grid-cols-2 gap-2">
        <label className="block space-y-1">
          <span className="text-2xs text-fg-subtle">Template</span>
          <select
            className={cn(fieldBase, 'h-7 text-xs')}
            value={clip.templateId ?? ''}
            onChange={(e) => {
              const t = captionTemplate(e.target.value);
              apply('Apply caption template', (tl) => updateText(tl, clip.id, { style: scaledStyle(t, out.width, out.height), animationPresetId: t.animation, templateId: t.id }));
            }}
          >
            <option value="" disabled>Custom</option>
            {CAPTION_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-2xs text-fg-subtle">Animation</span>
          <select className={cn(fieldBase, 'h-7 text-xs')} value={clip.animationPresetId ?? 'none'} onChange={(e) => apply('Change text animation', (tl) => updateText(tl, clip.id, { animationPresetId: e.target.value }))}>
            {Object.entries(TEXT_ANIMATIONS).map(([id, label]) => <option key={id} value={id} disabled={WORD_TIMED_ANIMATIONS.has(id) && !clip.words?.length}>{label}{WORD_TIMED_ANIMATIONS.has(id) && !clip.words?.length ? ' (captions only)' : ''}</option>)}
          </select>
        </label>
      </div>
      <label className="block space-y-1">
        <span className="text-2xs text-fg-subtle">Font</span>
        <select className={cn(fieldBase, 'h-7 text-xs')} value={style.fontFamily} onChange={(e) => setStyle('Change font', { fontFamily: e.target.value })}>
          {CAPTION_FONTS.map((f) => <option key={f.family} value={f.family}>{f.label}</option>)}
        </select>
      </label>
      {(
        [
          ['Size', 'fontSize', 12, 240, 1],
          ['Weight', 'fontWeight', 300, 900, 100],
          ['Outline', 'strokeWidth', 0, 20, 0.5],
          ['Glow', 'shadow', 0, 40, 1],
          ['Spacing', 'letterSpacing', -10, 40, 0.5],
          ['Line height', 'lineHeight', 0.8, 2.5, 0.05],
        ] as const
      ).map(([label, key, min, max, step]) => (
        <div key={key} className="grid grid-cols-[72px_minmax(0,1fr)_40px] items-center gap-2">
          <span className="text-2xs text-fg-muted">{label}</span>
          <Slider label={`Text ${label.toLowerCase()}`} value={Number(style[key] ?? (key === 'lineHeight' ? 1.22 : 0))} min={min} max={max} step={step} onChange={(v) => setStyle(`Change text ${label.toLowerCase()}`, { [key]: v }, `${clip.id}:${key}`)} />
          <span className="text-right font-mono text-2xs">{Math.round(Number(style[key] ?? (key === 'lineHeight' ? 1.22 : 0)) * 100) / 100}</span>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-2 text-2xs text-fg-muted">
        {(
          [
            ['Text colour', 'color', '#ffffff'],
            ['Highlight', 'highlightColor', '#facc15'],
            ['Outline colour', 'strokeColor', '#000000'],
            ['Background', 'backgroundColor', '#000000'],
          ] as const
        ).map(([label, key, fallback]) => (
          <label key={key} className="flex items-center gap-2">
            <input type="color" className="size-6 rounded-xs border border-line bg-transparent" value={hex(style[key], fallback)} onChange={(e) => setStyle(`Change ${label.toLowerCase()}`, { [key]: e.target.value }, `${clip.id}:${key}`)} />
            {label}
            {key !== 'color' && style[key] ? (
              <button type="button" className="ml-auto text-fg-subtle hover:text-fg" aria-label={`Remove ${label.toLowerCase()}`} onClick={() => setStyle(`Remove ${label.toLowerCase()}`, { [key]: null })}>
                <X className="size-3" />
              </button>
            ) : null}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-fg-muted">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="accent-accent" checked={!!style.uppercase} onChange={(e) => setStyle('Change text case', { uppercase: e.target.checked })} />
          Uppercase
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="accent-accent" checked={!!style.italic} onChange={(e) => setStyle('Change text style', { italic: e.target.checked })} />
          Italic
        </label>
        <div className="ml-auto flex gap-0.5" role="radiogroup" aria-label="Text alignment">
          {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([a, Icon]) => (
            <button key={a} type="button" role="radio" aria-checked={style.align === a} aria-label={`Align ${a}`} onClick={() => setStyle('Change alignment', { align: a })} className={cn('rounded-xs p-1 hover:bg-panel-3', style.align === a && 'bg-accent/20 text-fg')}>
              <Icon className="size-3.5" />
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-1">
        <span className="mr-1 text-2xs text-fg-subtle">Place</span>
        {([['Top', -0.35], ['Middle', 0], ['Bottom', 0.32]] as const).map(([label, f]) => (
          <Button key={label} size="sm" variant="ghost" className="h-6 px-2 text-2xs" onClick={() => apply(`Move text to ${label.toLowerCase()}`, (tl) => setClipProperty(resetClipProperty(tl, clip.id, 'y'), clip.id, 'y', Math.round(f * out.height)))}>
            {label}
          </Button>
        ))}
      </div>
    </Group>
  );
}

function StickerGroup({ clip }: { clip: Extract<Clip, { kind: 'sticker' }> }) {
  const { store } = useEditorContext();
  return (
    <Group title="Sticker">
      <select aria-label="Sticker artwork" className={cn(fieldBase, 'h-7 text-xs')} value={clip.stickerId} onChange={(e) => store.getState().apply('Swap sticker', (tl) => setSticker(tl, clip.id, e.target.value))}>
        {STICKER_DEFINITIONS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
      <p className="text-2xs text-fg-subtle">Stickers pop in and animate on their own. Use Transform to place, size and spin them; add keyframes to move them over time.</p>
    </Group>
  );
}

function FadeGroup({ clip }: { clip: Extract<Clip, { kind: 'media' }> }) {
  const { store } = useEditorContext();
  const fades = volumeFades(clip);
  const max = Math.min(5, clip.duration / 2);
  return (
    <div className="space-y-1.5">
      {(
        [
          ['Fade in', fades.fadeIn, (v: number) => store.getState().apply('Change fade in', (tl) => setVolumeFades(tl, clip.id, v, fades.fadeOut), `${clip.id}:fade-in`)],
          ['Fade out', fades.fadeOut, (v: number) => store.getState().apply('Change fade out', (tl) => setVolumeFades(tl, clip.id, fades.fadeIn, v), `${clip.id}:fade-out`)],
        ] as const
      ).map(([label, value, onChange]) => (
        <div key={label} className="grid grid-cols-[72px_minmax(0,1fr)_52px] items-center gap-2">
          <span className="text-2xs text-fg-muted">{label}</span>
          <Slider label={label} value={Math.min(max, value)} min={0} max={max} step={0.1} valueText={`${value.toFixed(1)} seconds`} onChange={onChange} />
          <span className="text-right font-mono text-2xs">{value.toFixed(1)}s</span>
        </div>
      ))}
    </div>
  );
}

const BLEND_MODES: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'lighten', 'darken', 'add'];

function ClipInspector({ clip, trackMagnetic, hasPrevious }: { clip: Clip; trackMagnetic: boolean; hasPrevious: boolean }) {
  const { store, clock, mediaById, project } = useEditorContext();
  const playhead = usePlayhead(clock);
  const local = Math.min(clip.duration, Math.max(0, playhead - clip.start));
  const apply = store.getState().apply;
  const asset = clip.kind === 'media' ? mediaById.get(clip.mediaId) : undefined;
  const isVideo = clip.kind === 'media' && asset?.kind === 'video';
  const isAudio = clip.kind === 'media' && asset?.kind === 'audio';
  const visual = clip.kind !== 'media' || isVideo;
  const out = outputDimensions(project.settings.aspectRatio, project.settings.resolution);
  const filter = clipFilter(clip);
  const adjust = clipAdjustments(clip);
  const effects = clip.effects.filter((e) => e.effectId !== FILTER_EFFECT_ID && e.effectId !== ADJUST_EFFECT_ID);
  const [effectToAdd, setEffectToAdd] = useState(EFFECT_DEFINITIONS[0]!.id);
  const Icon = isAudio ? Music2 : clip.kind === 'adjustment' ? SlidersHorizontal : clip.kind === 'text' ? Type : clip.kind === 'sticker' ? Smile : Film;
  const graded = visual && clip.kind !== 'text' && clip.kind !== 'sticker';

  return (
    <div>
      <div className="flex items-start gap-2 border-b border-line px-3 py-3">
        <Icon className="mt-0.5 size-4 shrink-0 text-accent-soft" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[13px] font-semibold text-fg">{clip.kind === 'adjustment' ? 'Adjustment layer' : clip.kind === 'text' ? (clip.words?.length ? 'Caption' : 'Text') : clip.kind === 'sticker' ? `Sticker: ${stickerDefinition(clip.stickerId)?.name ?? clip.stickerId}` : asset?.name ?? 'Missing media'}</h2>
          <p className="truncate font-mono text-2xs text-fg-subtle">
            {formatPrecise(clip.start)} – {formatPrecise(clip.start + clip.duration)}
            {clip.kind === 'media' ? ` · source ${formatPrecise(clip.sourceStart)}–${formatPrecise(clip.sourceEnd)}` : ''}
          </p>
        </div>
      </div>
      <div className="flex gap-1 border-b border-line px-3 py-2">
        <Button size="sm" variant="ghost" onClick={() => splitAtPlayhead(store, clock.time)}><Scissors /> Split</Button>
        <Button size="sm" variant="ghost" onClick={() => duplicateSelected(store)}><Copy /> Duplicate</Button>
        <Button size="sm" variant="ghost" onClick={() => deleteSelected(store)}><Trash2 /> Delete</Button>
      </div>

      <Group title="Timing">
        <div className="grid grid-cols-2 gap-2">
          <NumberField
            label="Start (s)"
            value={clip.start}
            step={0.1}
            min={0}
            disabled={trackMagnetic}
            hint={trackMagnetic ? 'Clips on the main track follow each other. Drag to reorder.' : undefined}
            onCommit={(v) => {
              const loc = findClip(store.getState().timeline, clip.id);
              if (loc) apply('Move clip', (tl, ctx) => moveClip(tl, clip.id, loc.track.id, v, ctx));
            }}
          />
          <NumberField label="Length (s)" value={clip.duration} step={0.1} min={0.1} onCommit={(v) => apply('Change length', (tl, ctx) => trimClip(tl, clip.id, 'end', clip.start + v, ctx))} />
        </div>
        {clip.kind === 'media' ? (
          <div className="space-y-1.5">
            <div className="grid grid-cols-[72px_minmax(0,1fr)_52px] items-center gap-2">
              <span className="text-2xs text-fg-muted">Speed</span>
              <Slider label="Speed" value={clip.speed} min={MIN_SPEED} max={MAX_SPEED} step={0.05} valueText={`${clip.speed} times`} onChange={(v) => apply('Change speed', (tl) => setClipSpeed(tl, clip.id, v), `${clip.id}:speed`)} />
              <span className="text-right font-mono text-2xs text-fg">{clip.speed}×</span>
            </div>
            <div className="flex gap-1">
              {[0.5, 1, 1.5, 2].map((s) => (
                <Button key={s} size="sm" variant={clip.speed === s ? 'secondary' : 'ghost'} className="h-6 px-2 text-2xs" onClick={() => apply('Change speed', (tl) => setClipSpeed(tl, clip.id, s))}>
                  {s}×
                </Button>
              ))}
            </div>
          </div>
        ) : null}
      </Group>

      {clip.kind === 'media' ? (
        <Group title="Audio">
          <PropRow label="Volume" clip={clip} prop="volume" animatable={clip.volume} local={local} min={0} max={100} step={1} scale={100} unit="%" />
          <label className="flex items-center gap-2 text-xs text-fg-muted">
            <input type="checkbox" className="accent-accent" checked={clip.muted} onChange={(e) => apply(e.target.checked ? 'Mute clip' : 'Unmute clip', (tl) => setClipFlags(tl, clip.id, { muted: e.target.checked }))} />
            Mute this clip
          </label>
          <FadeGroup clip={clip} />
        </Group>
      ) : null}

      {visual && clip.kind !== 'adjustment' ? (
        <Group
          title="Transform"
          actions={
            <Button size="sm" variant="ghost" className="h-6 px-1.5 text-2xs" onClick={() => apply('Reset transform', (tl) => (['x', 'y', 'scale', 'rotation', 'opacity'] as const).reduce((acc, p) => resetClipProperty(acc, clip.id, p), tl))}>
              <RotateCcw /> Reset
            </Button>
          }
        >
          <PropRow label="Position X" clip={clip} prop="x" animatable={clip.transform.x} local={local} min={-out.width} max={out.width} step={1} unit="px" />
          <PropRow label="Position Y" clip={clip} prop="y" animatable={clip.transform.y} local={local} min={-out.height} max={out.height} step={1} unit="px" />
          <PropRow label="Scale" clip={clip} prop="scale" animatable={clip.transform.scale} local={local} min={10} max={400} step={1} scale={100} unit="%" />
          <PropRow label="Rotation" clip={clip} prop="rotation" animatable={clip.transform.rotation} local={local} min={-180} max={180} step={1} unit="°" />
          <PropRow label="Opacity" clip={clip} prop="opacity" animatable={clip.transform.opacity} local={local} min={0} max={100} step={1} scale={100} unit="%" />
          <label className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-2">
            <span className="text-2xs text-fg-muted">Blend</span>
            <select className={cn(fieldBase, 'h-7 text-xs')} value={clip.blendMode} onChange={(e) => apply('Change blend mode', (tl) => setClipFlags(tl, clip.id, { blendMode: e.target.value as BlendMode }))}>
              {BLEND_MODES.map((m) => <option key={m} value={m}>{m[0]!.toUpperCase() + m.slice(1)}</option>)}
            </select>
          </label>
        </Group>
      ) : null}

      {clip.kind === 'text' ? <TextGroup clip={clip} /> : null}
      {clip.kind === 'sticker' ? <StickerGroup clip={clip} /> : null}

      {graded ? (
        <>
          <Group title="Filter" actions={filter ? <Button size="sm" variant="ghost" className="h-6 px-1.5 text-2xs" onClick={() => apply('Remove filter', (tl, ctx) => setFilter(tl, clip.id, null, 0, ctx))}><X /> Remove</Button> : null}>
            <select
              aria-label="Filter preset"
              className={cn(fieldBase, 'h-7 text-xs')}
              value={filter?.presetId ?? ''}
              onChange={(e) => apply('Apply filter', (tl, ctx) => setFilter(tl, clip.id, e.target.value || null, filter?.amount ?? 1, ctx))}
            >
              <option value="">None</option>
              {FILTER_CATEGORIES.map((c) => (
                <optgroup key={c} label={c}>
                  {FILTER_PRESETS.filter((p) => p.category === c).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </optgroup>
              ))}
            </select>
            {filter ? (
              <div className="grid grid-cols-[72px_minmax(0,1fr)_52px] items-center gap-2">
                <span className="text-2xs text-fg-muted">Amount</span>
                <Slider label="Filter amount" value={filter.amount * 100} min={0} max={100} step={1} valueText={`${Math.round(filter.amount * 100)} percent`} onChange={(v) => apply('Change filter amount', (tl, ctx) => setFilter(tl, clip.id, filter.presetId, v / 100, ctx), `${clip.id}:filter`)} />
                <span className="text-right font-mono text-2xs text-fg">{Math.round(filter.amount * 100)}%</span>
              </div>
            ) : null}
          </Group>

          <Group title="Adjust" actions={Object.keys(adjust).length ? <Button size="sm" variant="ghost" className="h-6 px-1.5 text-2xs" onClick={() => apply('Reset adjustments', (tl, ctx) => setAdjustments(tl, clip.id, Object.fromEntries(Object.keys(adjust).map((k) => [k, 0])), ctx))}><RotateCcw /> Reset</Button> : null}>
            {ADJUST_CONTROLS.map((c) => {
              const v = adjust[c.key] ?? 0;
              return (
                <div key={c.key} className="grid grid-cols-[72px_minmax(0,1fr)_52px] items-center gap-2">
                  <span className="text-2xs text-fg-muted">{c.label}</span>
                  <Slider label={c.label} value={v} min={c.min} max={c.max} step={c.step} valueText={String(v)} onChange={(nv) => apply(`Adjust ${c.label.toLowerCase()}`, (tl, ctx) => setAdjustments(tl, clip.id, { [c.key]: nv }, ctx), `${clip.id}:adj:${c.key}`)} />
                  <span className="text-right font-mono text-2xs text-fg">{c.key === 'hue' ? Math.round(v) : v.toFixed(2)}</span>
                </div>
              );
            })}
          </Group>

          <Group title="Effects">
            {effects.length === 0 ? <p className="text-2xs text-fg-subtle">No effects. Add one at the playhead below or from the Effects library.</p> : null}
            <ul className="space-y-2">
              {effects.map((e) => {
                const def = effectDefinition(e.effectId);
                return (
                  <li key={e.id} className="space-y-1.5 rounded-sm border border-line bg-bg-raised p-2">
                    <div className="flex items-center gap-2">
                      <input type="checkbox" className="accent-accent" aria-label={`Enable ${def?.name ?? e.effectId}`} checked={e.enabled} onChange={(ev) => apply(ev.target.checked ? 'Enable effect' : 'Disable effect', (tl) => updateEffect(tl, clip.id, e.id, { enabled: ev.target.checked }))} />
                      <span className="flex-1 truncate text-xs text-fg">{def?.name ?? `${e.effectId} (unavailable)`}</span>
                      <Button size="icon-sm" variant="ghost" className="size-6" aria-label={`Remove ${def?.name ?? e.effectId}`} onClick={() => apply('Remove effect', (tl) => removeEffect(tl, clip.id, e.id))}><X /></Button>
                    </div>
                    <div className="grid grid-cols-[56px_minmax(0,1fr)_40px] items-center gap-2">
                      <span className="text-2xs text-fg-subtle">Strength</span>
                      <Slider label={`${def?.name ?? 'Effect'} strength`} value={e.intensity.value * 100} min={0} max={100} step={1} onChange={(v) => apply('Change effect strength', (tl) => updateEffect(tl, clip.id, e.id, { intensity: v / 100 }), `${e.id}:intensity`)} />
                      <span className="text-right font-mono text-2xs">{Math.round(e.intensity.value * 100)}%</span>
                    </div>
                    {e.range ? (
                      <div className="grid grid-cols-2 gap-2">
                        <NumberField label="Starts at (s into clip)" value={e.range.start} step={0.05} min={0} onCommit={(v) => apply('Move effect', (tl) => updateEffect(tl, clip.id, e.id, { range: { start: v, end: v + (e.range!.end - e.range!.start) } }))} />
                        <NumberField label="Length (s)" value={e.range.end - e.range.start} step={0.05} min={0.02} onCommit={(v) => apply('Change effect length', (tl) => updateEffect(tl, clip.id, e.id, { range: { start: e.range!.start, end: e.range!.start + v } }))} />
                      </div>
                    ) : (
                      <p className="text-2xs text-fg-subtle">Applies to the whole clip.</p>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="flex gap-1.5">
              <select aria-label="Effect to add" className={cn(fieldBase, 'h-7 flex-1 text-xs')} value={effectToAdd} onChange={(e) => setEffectToAdd(e.target.value)}>
                {EFFECT_CATEGORIES.map((c) => (
                  <optgroup key={c} label={c}>
                    {EFFECT_DEFINITIONS.filter((d) => d.category === c).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </optgroup>
                ))}
              </select>
              <Button size="sm" variant="secondary" onClick={() => apply(`Add ${effectDefinition(effectToAdd)?.name ?? 'effect'}`, (tl, ctx) => addEffect(tl, clip.id, effectToAdd, ctx, { at: clock.time }).timeline)}>
                Add at playhead
              </Button>
            </div>
          </Group>
        </>
      ) : null}

      {visual && clip.kind === 'media' ? (
        <Group title="Transition in">
          {hasPrevious ? (
            <>
              <select
                aria-label="Transition into this clip"
                className={cn(fieldBase, 'h-7 text-xs')}
                value={clip.transitionIn?.transitionId ?? ''}
                onChange={(e) => apply(e.target.value ? 'Set transition' : 'Remove transition', (tl) => setTransition(tl, clip.id, e.target.value || null))}
              >
                <option value="">Cut (none)</option>
                {TRANSITION_DEFINITIONS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              {clip.transitionIn ? (
                <>
                  <div className="grid grid-cols-[72px_minmax(0,1fr)_52px] items-center gap-2">
                    <span className="text-2xs text-fg-muted">Length</span>
                    <Slider label="Transition length" value={Math.min(maxTransitionSec(clip), clip.transitionIn.durationSec)} min={0.1} max={maxTransitionSec(clip)} step={0.05} valueText={`${clip.transitionIn.durationSec} seconds`} onChange={(v) => apply('Change transition length', (tl) => setTransition(tl, clip.id, clip.transitionIn!.transitionId, v), `${clip.id}:transition`)} />
                    <span className="text-right font-mono text-2xs">{clip.transitionIn.durationSec.toFixed(2)}s</span>
                  </div>
                  <div className="grid grid-cols-[72px_minmax(0,1fr)_52px] items-center gap-2">
                    <span className="text-2xs text-fg-muted" title="Holds the middle of the transition, such as black between shots with Dip to black">Pause</span>
                    <Slider label="Pause between clips" value={holdOf(clip.transitionIn)} min={0} max={Math.max(0.05, maxTransitionSec(clip) * 0.8)} step={0.05} valueText={`${holdOf(clip.transitionIn)} seconds`} onChange={(v) => apply('Change pause between clips', (tl) => setTransition(tl, clip.id, clip.transitionIn!.transitionId, undefined, { holdSec: v }), `${clip.id}:hold`)} />
                    <span className="text-right font-mono text-2xs">{holdOf(clip.transitionIn).toFixed(2)}s</span>
                  </div>
                  <p className="text-[10px] text-fg-subtle">Up to {maxTransitionSec(clip).toFixed(1)}s for this clip. The pause holds the transition’s midpoint.</p>
                </>
              ) : null}
            </>
          ) : (
            <p className="text-2xs text-fg-subtle">A transition needs a clip directly before this one on the same track.</p>
          )}
        </Group>
      ) : null}
    </div>
  );
}

/** Properties of the selected clip, evaluated at the playhead. */
export function Inspector() {
  const timeline = useEditor((s) => s.timeline);
  const selectedId = useEditor((s) => s.selection.clipId);
  const selected = useMemo(() => (selectedId ? findClip(timeline, selectedId) : null), [timeline, selectedId]);
  if (!selected) {
    return (
      <div className="space-y-2 p-4 text-xs text-fg-muted">
        <p className="font-medium text-fg">Nothing selected</p>
        <p>Select a clip on the timeline to trim it, change its speed, position and colour, add effects and keyframes, or set a transition. Add text, stickers, voiceovers and templates from the library on the left.</p>
        <p className="text-fg-subtle">Keyframes: move the playhead, then press the diamond next to a property. Changing an animated property at the playhead updates its keyframe there.</p>
      </div>
    );
  }
  return <ClipInspector key={selected.clip.id} clip={selected.clip} trackMagnetic={!!selected.track.magnetic} hasPrevious={adjacentPrevious(selected.track, selected.clip) !== null} />;
}
