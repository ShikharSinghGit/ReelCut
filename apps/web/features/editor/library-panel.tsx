'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Tabs } from 'radix-ui';
import { AudioLines, Check, Film, Images, Layers, LayoutTemplate, Music2, Plus, Shuffle, Smile, Sparkles, Palette, Type, Wand2, X } from 'lucide-react';
import {
  addGrade,
  EFFECT_CATEGORIES,
  EFFECT_DEFINITIONS,
  FILTER_CATEGORIES,
  FILTER_PRESETS,
  gradePixel,
  IDENTITY_GRADE,
  TRANSITION_DEFINITIONS,
  type FilterCategory,
  type FilterPreset,
} from '@reelai/effects-library';
import { formatDuration, type Clip, type MediaAsset, type MediaId } from '@reelai/shared-types';
import { addEffect, adjacentPrevious, clipFilter, findClip, holdOf, maxTransitionSec, removeEffect, setFilter, setGlobalFilter, setTransition, setTransitionsOnCuts, timelineDuration } from '@reelai/timeline-engine';
import { Button } from '@/components/ui/button';
import { fieldBase } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import { useThumbnail } from '@/hooks/queries';
import { useObjectUrl } from '@/hooks/use-object-url';
import { cn } from '@/lib/cn';
import { getFrame } from '@/lib/frame-grabber';
import { addAudio, addOverlay, addToMainTrack } from './editor-actions';
import { useEditor, useEditorContext } from './editor-context';
import { AiPanel } from './ai-panel';
import { AudioPanel } from './audio-panel';
import { StickersPanel } from './stickers-panel';
import { TemplatesPanel } from './templates-panel';
import { TextPanel } from './text-panel';
import { StylesPanel } from './styles-panel';

const tabClass =
  'flex flex-col items-center gap-0.5 rounded-xs px-0.5 py-1.5 text-[9px] font-semibold uppercase tracking-[0.06em] text-fg-subtle transition-colors hover:bg-panel-2 hover:text-fg data-[state=active]:bg-accent/15 data-[state=active]:text-fg [&_svg]:size-3.5';

function MediaItem({ asset }: { asset: MediaAsset }) {
  const { store, clock } = useEditorContext();
  const { data } = useThumbnail(asset.thumbnailKey);
  const url = useObjectUrl(data);
  const isAudio = asset.kind === 'audio';
  return (
    <li className="flex gap-2 rounded-sm border border-line bg-bg-raised p-1.5">
      <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xs bg-panel-3">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- blob: URL
          <img src={url} alt="" className="size-full object-cover" />
        ) : isAudio ? (
          <Music2 className="size-4 text-cyan" aria-hidden />
        ) : (
          <Film className="size-4 text-fg-subtle" aria-hidden />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs text-fg" title={asset.name}>{asset.name}</p>
        <p className="font-mono text-2xs text-fg-subtle">{formatDuration(asset.metadata.durationSec)}</p>
        <div className="mt-1 flex gap-1">
          {isAudio ? (
            <Button size="sm" variant="secondary" className="h-6 px-2 text-2xs" aria-label={`Add ${asset.name} at the playhead`} onClick={() => addAudio(store, asset, clock.time)}>
              <Plus /> Add at playhead
            </Button>
          ) : (
            <>
              <Button size="sm" variant="secondary" className="h-6 px-2 text-2xs" aria-label={`Add ${asset.name} to the end`} onClick={() => addToMainTrack(store, asset)}>
                <Plus /> Add
              </Button>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-2xs" aria-label={`Add ${asset.name} as an overlay at the playhead`} title="Adds the clip above the main track at the playhead" onClick={() => addOverlay(store, asset, clock.time)}>
                <Layers /> Overlay
              </Button>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function MediaTab() {
  const { media } = useEditorContext();
  const videos = media.filter((m) => m.kind === 'video');
  const audio = media.filter((m) => m.kind === 'audio');
  return (
    <div className="space-y-3 p-3">
      {media.length === 0 ? <p className="text-xs text-fg-muted">This project has no media. Add clips and music on the project page.</p> : null}
      {videos.length ? (
        <section aria-label="Video clips" className="space-y-1.5">
          <h3 className="text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Clips</h3>
          <ul className="space-y-1.5">{videos.map((m) => <MediaItem key={m.id} asset={m} />)}</ul>
        </section>
      ) : null}
      {audio.length ? (
        <section aria-label="Audio" className="space-y-1.5">
          <h3 className="text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Audio</h3>
          <ul className="space-y-1.5">{audio.map((m) => <MediaItem key={m.id} asset={m} />)}</ul>
        </section>
      ) : null}
    </div>
  );
}

const SWATCH_W = 96;
const SWATCH_H = 64;

/** A small frame of the clip, as pixels, for filter swatches. */
function useSwatchSource(mediaId: MediaId | null, time: number): ImageData | null {
  const [pixels, setPixels] = useState<ImageData | null>(null);
  useEffect(() => {
    if (!mediaId) return;
    let cancelled = false;
    void (async () => {
      try {
        const blob = await getFrame(mediaId, time, 160);
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width = SWATCH_W;
        canvas.height = SWATCH_H;
        const ctx = canvas.getContext('2d')!;
        const cover = Math.max(SWATCH_W / bitmap.width, SWATCH_H / bitmap.height);
        ctx.drawImage(bitmap, (SWATCH_W - bitmap.width * cover) / 2, (SWATCH_H - bitmap.height * cover) / 2, bitmap.width * cover, bitmap.height * cover);
        bitmap.close();
        if (!cancelled) setPixels(ctx.getImageData(0, 0, SWATCH_W, SWATCH_H));
      } catch {
        // No swatch frame (for example, the clip is missing): swatches show the preset name only.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mediaId, time]);
  return pixels;
}

/**
 * Swatches are graded on the CPU, about 6,000 pixels each. Rendering all 106
 * at once froze the editor for a moment, so they render one per idle slice,
 * and only once scrolled into view.
 */
const swatchQueue: (() => void)[] = [];
let swatchPumping = false;
function scheduleSwatch(job: () => void): () => void {
  swatchQueue.push(job);
  if (!swatchPumping) {
    swatchPumping = true;
    const idle = (cb: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 120 }) : setTimeout(cb, 16));
    const pump = () => {
      const started = performance.now();
      // Several per slice while there is time; stay under one frame.
      while (swatchQueue.length && performance.now() - started < 8) swatchQueue.shift()!();
      if (swatchQueue.length) idle(pump);
      else swatchPumping = false;
    };
    idle(pump);
  }
  return () => {
    const i = swatchQueue.indexOf(job);
    if (i >= 0) swatchQueue.splice(i, 1);
  };
}

/** Draws the source frame through a preset with the same grade math as the GPU shader. */
const Swatch = memo(function Swatch({ source, preset }: { source: ImageData | null; preset: FilterPreset | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return setVisible(true);
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !source || !visible) return;
    return scheduleSwatch(() => paint(canvas, source, preset));
  }, [source, preset, visible]);
  return <canvas ref={ref} width={SWATCH_W} height={SWATCH_H} aria-hidden className="block w-full rounded-xs bg-panel-3" style={{ aspectRatio: `${SWATCH_W} / ${SWATCH_H}` }} />;
});

function paint(canvas: HTMLCanvasElement, source: ImageData, preset: FilterPreset | null): void {
  const grade = preset ? addGrade(IDENTITY_GRADE, preset.grade) : IDENTITY_GRADE;
  const out = new ImageData(SWATCH_W, SWATCH_H);
  const src = source.data;
  for (let y = 0; y < SWATCH_H; y++) {
    for (let x = 0; x < SWATCH_W; x++) {
      const i = (y * SWATCH_W + x) * 4;
      const noise = ((x * 7919 + y * 104729) % 1000) / 1000;
      const [r, g, b] = gradePixel([src[i]! / 255, src[i + 1]! / 255, src[i + 2]! / 255], grade, [x / SWATCH_W, 1 - y / SWATCH_H], noise);
      out.data[i] = r * 255;
      out.data[i + 1] = g * 255;
      out.data[i + 2] = b * 255;
      out.data[i + 3] = 255;
    }
  }
  canvas.getContext('2d')!.putImageData(out, 0, 0);
}

function FiltersTab() {
  const { store, media } = useEditorContext();
  const timeline = useEditor((s) => s.timeline);
  const selectedId = useEditor((s) => s.selection.clipId);
  const selected = useMemo(() => (selectedId ? findClip(timeline, selectedId)?.clip ?? null : null), [timeline, selectedId]);
  const visualSelected = selected && (selected.kind === 'adjustment' || (selected.kind === 'media' && media.find((m) => m.id === selected.mediaId)?.kind === 'video')) ? selected : null;
  const [target, setTarget] = useState<'clip' | 'all'>('clip');
  const effectiveTarget = visualSelected ? target : 'all';
  const [category, setCategory] = useState<FilterCategory | 'All'>('All');
  const globalClip = useMemo(() => timeline.tracks.find((t) => t.kind === 'effect')?.clips.find((c) => c.kind === 'adjustment') ?? null, [timeline]);
  const current = effectiveTarget === 'clip' && visualSelected ? clipFilter(visualSelected) : globalClip ? clipFilter(globalClip) : null;
  const sourceClip: Clip | undefined = (visualSelected?.kind === 'media' ? visualSelected : undefined) ?? timeline.tracks.flatMap((t) => t.clips).find((c) => c.kind === 'media' && media.find((m) => m.id === c.mediaId)?.kind === 'video');
  const source = useSwatchSource(sourceClip?.kind === 'media' ? sourceClip.mediaId : null, sourceClip?.kind === 'media' ? sourceClip.sourceStart + 0.3 : 0);
  const presets = category === 'All' ? FILTER_PRESETS : FILTER_PRESETS.filter((p) => p.category === category);

  const apply = (presetId: string | null, amount: number, key?: string) => {
    const { apply: run } = store.getState();
    const label = presetId ? `Apply filter ${FILTER_PRESETS.find((p) => p.id === presetId)?.name ?? ''}`.trim() : 'Remove filter';
    if (effectiveTarget === 'clip' && visualSelected) run(label, (tl, ctx) => setFilter(tl, visualSelected.id, presetId, amount, ctx), key);
    else run(`${label} to the whole video`, (tl, ctx) => setGlobalFilter(tl, presetId, amount, Math.max(0.1, timelineDuration(tl)), ctx), key);
  };

  return (
    <div className="space-y-3 p-3">
      <div role="radiogroup" aria-label="Apply filters to" className="grid grid-cols-2 gap-1 rounded-sm border border-line bg-bg-raised p-0.5">
        {([['clip', 'Selected clip'], ['all', 'Whole video']] as const).map(([v, label]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={effectiveTarget === v}
            disabled={v === 'clip' && !visualSelected}
            title={v === 'clip' && !visualSelected ? 'Select a video clip on the timeline first' : undefined}
            onClick={() => setTarget(v)}
            className={cn('rounded-xs py-1 text-2xs font-medium text-fg-muted disabled:opacity-40', effectiveTarget === v && 'bg-accent/20 text-fg shadow-glow')}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={cn('flex items-center gap-2 rounded-sm border p-2', current ? 'border-accent/60 bg-accent/10' : 'border-dashed border-line')} role="status" data-testid="filter-status">
        {current ? <Check className="size-3.5 shrink-0 text-accent-soft" aria-hidden /> : null}
        <div className="min-w-0 flex-1 text-2xs">
          {current ? (
            <>
              <span className="font-semibold text-fg">{FILTER_PRESETS.find((p) => p.id === current.presetId)?.name ?? 'Filter'}</span>
              <span className="text-fg-muted"> applied to {effectiveTarget === 'clip' ? 'the selected clip' : 'the whole video'} at {Math.round(current.amount * 100)}%</span>
            </>
          ) : (
            <span className="text-fg-subtle">No filter on {effectiveTarget === 'clip' ? 'the selected clip' : 'the whole video'}.</span>
          )}
          {effectiveTarget === 'clip' && globalClip && clipFilter(globalClip) ? (
            <span className="block text-fg-subtle">Whole video also has {FILTER_PRESETS.find((p) => p.id === clipFilter(globalClip)!.presetId)?.name}.</span>
          ) : null}
        </div>
        {current ? (
          <Button size="icon-sm" variant="ghost" className="size-6" aria-label="Remove filter" onClick={() => apply(null, 0)}>
            <X />
          </Button>
        ) : null}
      </div>
      {current ? (
        <div className="grid grid-cols-[56px_minmax(0,1fr)_40px] items-center gap-2">
          <span className="text-2xs text-fg-muted">Amount</span>
          <Slider label="Filter amount" value={current.amount * 100} min={0} max={100} step={1} valueText={`${Math.round(current.amount * 100)} percent`} onChange={(v) => apply(current.presetId, v / 100, `filter-amount:${effectiveTarget}`)} />
          <span className="text-right font-mono text-2xs">{Math.round(current.amount * 100)}%</span>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-1" role="group" aria-label="Filter categories">
        {(['All', ...FILTER_CATEGORIES] as const).map((c) => (
          <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className={cn('rounded-full border border-line px-2 py-0.5 text-2xs text-fg-muted hover:border-line-strong', category === c && 'border-accent bg-accent/15 text-fg')}>
            {c}
          </button>
        ))}
      </div>
      <ul className="grid grid-cols-3 gap-1.5" aria-label="Filters">
        <li>
          <button type="button" aria-pressed={!current} onClick={() => apply(null, 0)} className={cn('w-full space-y-1 rounded-sm p-1 text-left hover:bg-panel-3', !current && 'bg-accent/15 ring-1 ring-accent')}>
            <Swatch source={source} preset={null} />
            <span className="block truncate text-[10px] text-fg-muted">None</span>
          </button>
        </li>
        {presets.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              aria-pressed={current?.presetId === p.id}
              aria-label={`Filter ${p.name}`}
              onClick={() => apply(p.id, current?.amount || 1)}
              className={cn('relative w-full space-y-1 rounded-sm p-1 text-left hover:bg-panel-3', current?.presetId === p.id && 'bg-accent/15 ring-2 ring-accent')}
            >
              <Swatch source={source} preset={p} />
              {current?.presetId === p.id ? (
                <span className="absolute right-1.5 top-1.5 flex size-4 items-center justify-center rounded-full bg-accent text-white shadow" aria-hidden>
                  <Check className="size-3" />
                </span>
              ) : null}
              <span className={cn('block truncate text-[10px]', current?.presetId === p.id ? 'font-semibold text-fg' : 'text-fg-muted')}>{p.name}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="text-2xs text-fg-subtle">{FILTER_PRESETS.length} filters. Whole-video filters go on an adjustment layer above every track.</p>
    </div>
  );
}

function useSelectedVisual() {
  const { media } = useEditorContext();
  const timeline = useEditor((s) => s.timeline);
  const selectedId = useEditor((s) => s.selection.clipId);
  return useMemo(() => {
    const loc = selectedId ? findClip(timeline, selectedId) : null;
    if (!loc) return null;
    const c = loc.clip;
    const visual = c.kind === 'adjustment' || (c.kind === 'media' && media.find((m) => m.id === c.mediaId)?.kind === 'video');
    return visual ? loc : null;
  }, [timeline, selectedId, media]);
}

function EffectsTab() {
  const { store, clock } = useEditorContext();
  const selected = useSelectedVisual();
  const onClip = (effectId: string) => selected?.clip.effects.filter((e) => e.effectId === effectId) ?? [];
  const total = selected ? selected.clip.effects.filter((e) => effectDefinitionIds.has(e.effectId)).length : 0;
  return (
    <div className="space-y-3 p-3">
      <p className="text-2xs text-fg-subtle" role="status">
        {selected ? (total ? `${total} effect${total === 1 ? '' : 's'} on the selected clip (marked below). Adds go at the playhead.` : 'Adds to the selected clip at the playhead.') : 'Select a clip on the timeline to add effects to it.'}
      </p>
      {EFFECT_CATEGORIES.map((cat) => (
        <section key={cat} aria-label={cat} className="space-y-1">
          <h3 className="text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">{cat}</h3>
          <ul className="space-y-1">
            {EFFECT_DEFINITIONS.filter((d) => d.category === cat).map((d) => {
              const added = onClip(d.id);
              return (
              <li key={d.id} className={cn('flex items-center gap-2 rounded-sm border bg-bg-raised px-2 py-1.5', added.length ? 'border-warning/60 bg-warning/10' : 'border-line')}>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1 text-xs text-fg">
                    {d.name}
                    {added.length ? (
                      <span className="flex items-center gap-0.5 rounded-full bg-warning/25 px-1.5 text-[10px] font-semibold text-warning">
                        <Check className="size-2.5" aria-hidden /> Added{added.length > 1 ? ` ×${added.length}` : ''}
                      </span>
                    ) : null}
                  </p>
                  <p className="truncate text-2xs text-fg-subtle" title={d.description}>{d.description}</p>
                </div>
                {added.length ? (
                  <Button size="icon-sm" variant="ghost" className="size-6" aria-label={`Remove ${d.name}`} onClick={() => selected && store.getState().apply(`Remove ${d.name}`, (tl) => removeEffect(tl, selected.clip.id, added[added.length - 1]!.id))}>
                    <X />
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-6 px-2 text-2xs"
                  disabled={!selected}
                  aria-label={`Add ${d.name}`}
                  onClick={() => selected && store.getState().apply(`Add ${d.name}`, (tl, ctx) => addEffect(tl, selected.clip.id, d.id, ctx, { at: clock.time }).timeline)}
                >
                  <Plus /> Add
                </Button>
              </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

const effectDefinitionIds = new Set(EFFECT_DEFINITIONS.map((d) => d.id));

function mainTrackOf(tl: { tracks: readonly { id: string; kind: string; magnetic?: boolean }[] }): string | null {
  return (tl.tracks.find((t) => t.kind === 'video' && t.magnetic) ?? tl.tracks.find((t) => t.kind === 'video'))?.id ?? null;
}

function TransitionsTab() {
  const { store } = useEditorContext();
  const timeline = useEditor((s) => s.timeline);
  const selected = useSelectedVisual();
  const canTransition = !!selected && selected.clip.kind === 'media' && adjacentPrevious(selected.track, selected.clip) !== null;
  const tr = canTransition ? selected!.clip.transitionIn : null;
  const current = tr?.transitionId ?? null;
  const [pick, setPick] = useState('cross-dissolve');
  const [allLength, setAllLength] = useState(0.5);
  const [allHold, setAllHold] = useState(0);
  const main = mainTrackOf(timeline);
  const cuts = main ? timeline.tracks.find((t) => t.id === main)!.clips.filter((c, i, all) => i > 0 && Math.abs(all[i - 1]!.start + all[i - 1]!.duration - c.start) < 1e-3).length : 0;
  const max = canTransition ? maxTransitionSec(selected!.clip) : 5;
  const hold = holdOf(tr);
  const setSelected = (id: string | null, duration?: number, holdSec?: number, key?: string) =>
    selected && store.getState().apply(id ? `Transition: ${TRANSITION_DEFINITIONS.find((d) => d.id === id)?.name ?? ''}` : 'Remove transition', (tl) => setTransition(tl, selected.clip.id, id, duration, holdSec === undefined ? {} : { holdSec }), key);

  return (
    <div className="space-y-3 p-3">
      <div className={cn('rounded-sm border p-2 text-2xs', current ? 'border-success/60 bg-success/10' : 'border-dashed border-line')} role="status" data-testid="transition-status">
        {canTransition ? (
          current ? (
            <span className="text-fg"><Check className="mr-1 inline size-3 text-success" aria-hidden /><b>{TRANSITION_DEFINITIONS.find((d) => d.id === current)?.name}</b> into the selected clip, {tr!.durationSec.toFixed(2)}s{hold ? ` with a ${hold.toFixed(2)}s pause` : ''}.</span>
          ) : (
            <span className="text-fg-subtle">The selected clip starts with a hard cut. Pick a transition below.</span>
          )
        ) : (
          <span className="text-fg-subtle">Select the clip a transition should lead into (it needs a clip directly before it), or set every cut at once below.</span>
        )}
      </div>

      {canTransition && current ? (
        <div className="space-y-2 rounded-sm border border-line bg-bg-raised p-2">
          <div className="grid grid-cols-[52px_minmax(0,1fr)_40px] items-center gap-2">
            <span className="text-2xs text-fg-muted">Length</span>
            <Slider label="Transition length" value={Math.min(max, tr!.durationSec)} min={0.1} max={max} step={0.05} valueText={`${tr!.durationSec.toFixed(2)} seconds`} onChange={(v) => setSelected(current, v, undefined, `${selected!.clip.id}:transition`)} />
            <span className="text-right font-mono text-2xs">{tr!.durationSec.toFixed(2)}s</span>
          </div>
          <div className="grid grid-cols-[52px_minmax(0,1fr)_40px] items-center gap-2">
            <span className="text-2xs text-fg-muted" title="A pause at the middle of the transition: black for Dip to black, white for Dip to white">Pause</span>
            <Slider label="Pause between clips" value={hold} min={0} max={Math.max(0.05, max * 0.8)} step={0.05} valueText={`${hold.toFixed(2)} seconds`} onChange={(v) => setSelected(current, undefined, v, `${selected!.clip.id}:hold`)} />
            <span className="text-right font-mono text-2xs">{hold.toFixed(2)}s</span>
          </div>
          <p className="text-[10px] text-fg-subtle">Up to {max.toFixed(1)}s for this clip (80% of its length). The pause holds the midpoint, such as black between shots with Dip to black.</p>
          <Button size="sm" variant="ghost" className="h-6 px-1.5 text-2xs" onClick={() => setSelected(null)}><X /> Remove transition</Button>
        </div>
      ) : null}

      <ul className="grid grid-cols-2 gap-1.5" aria-label="Transitions">
        {TRANSITION_DEFINITIONS.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              aria-pressed={canTransition ? current === d.id : pick === d.id}
              onClick={() => (canTransition ? setSelected(d.id) : setPick(d.id))}
              title={d.description}
              className={cn(
                'relative w-full rounded-sm border border-line bg-bg-raised px-2 py-2 text-left text-xs text-fg hover:border-line-strong',
                (canTransition ? current === d.id : pick === d.id) && 'border-success bg-success/15 ring-1 ring-success',
              )}
            >
              {d.name}
              <span className="block text-2xs text-fg-subtle">{d.defaultDurationSec}s</span>
              {canTransition && current === d.id ? <Check className="absolute right-1.5 top-1.5 size-3 text-success" aria-hidden /> : null}
            </button>
          </li>
        ))}
      </ul>

      <section aria-label="Every cut" className="space-y-2 rounded-sm border border-line bg-bg-raised p-2">
        <h3 className="flex items-center gap-1 text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted"><Shuffle className="size-3" aria-hidden /> Every cut on the main track ({cuts})</h3>
        <label className="grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2">
          <span className="text-2xs text-fg-muted">Style</span>
          <select className={cn(fieldBase, 'h-7 text-xs')} value={canTransition && current ? current : pick} onChange={(e) => setPick(e.target.value)}>
            {TRANSITION_DEFINITIONS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-[52px_minmax(0,1fr)_40px] items-center gap-2">
          <span className="text-2xs text-fg-muted">Length</span>
          <Slider label="Length for every cut" value={allLength} min={0.1} max={3} step={0.05} valueText={`${allLength} seconds`} onChange={setAllLength} />
          <span className="text-right font-mono text-2xs">{allLength.toFixed(2)}s</span>
        </div>
        <div className="grid grid-cols-[52px_minmax(0,1fr)_40px] items-center gap-2">
          <span className="text-2xs text-fg-muted">Pause</span>
          <Slider label="Pause for every cut" value={allHold} min={0} max={2} step={0.05} valueText={`${allHold} seconds`} onChange={setAllHold} />
          <span className="text-right font-mono text-2xs">{allHold.toFixed(2)}s</span>
        </div>
        <div className="flex gap-1.5">
          <Button size="sm" variant="secondary" className="flex-1" disabled={!main || cuts === 0} onClick={() => main && store.getState().apply('Transitions on every cut', (tl) => setTransitionsOnCuts(tl, main, canTransition && current ? current : pick, allLength, { holdSec: allHold }))}>
            Apply to {cuts} cut{cuts === 1 ? '' : 's'}
          </Button>
          <Button size="sm" variant="ghost" disabled={!main || cuts === 0} onClick={() => main && store.getState().apply('Remove all transitions', (tl) => setTransitionsOnCuts(tl, main, null))}>Clear</Button>
        </div>
        <p className="text-[10px] text-fg-subtle">Each is limited to 80% of its clip, so short clips get shorter transitions.</p>
      </section>
    </div>
  );
}

const TABS = [
  { value: 'media', label: 'Media', icon: Film },
  { value: 'templates', label: 'Templates', icon: LayoutTemplate },
  { value: 'text', label: 'Text', icon: Type },
  { value: 'stickers', label: 'Stickers', icon: Smile },
  { value: 'audio', label: 'Audio', icon: AudioLines },
  { value: 'filters', label: 'Filters', icon: Palette },
  { value: 'effects', label: 'Effects', icon: Sparkles },
  { value: 'transitions', label: 'Transitions', icon: Images },
  { value: 'ai', label: 'AI', icon: Wand2 },
  { value: 'styles', label: 'Styles', icon: Layers },
] as const;

/** Media, templates, text, stickers, audio, filters, effects, transitions, on-device AI tools and styles. */
export function LibraryPanel() {
  return (
    <Tabs.Root defaultValue="media" className="flex h-full min-h-0 flex-col">
      <Tabs.List aria-label="Library" className="grid shrink-0 grid-cols-5 gap-0.5 border-b border-line p-1">
        {TABS.map(({ value, label, icon: Icon }) => (
          <Tabs.Trigger key={value} value={value} className={tabClass}>
            <Icon aria-hidden />
            {label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <Tabs.Content value="media" className="min-h-0 flex-1 overflow-y-auto"><MediaTab /></Tabs.Content>
      <Tabs.Content value="templates" className="min-h-0 flex-1 overflow-y-auto"><TemplatesPanel /></Tabs.Content>
      <Tabs.Content value="text" className="min-h-0 flex-1 overflow-y-auto"><TextPanel /></Tabs.Content>
      <Tabs.Content value="stickers" className="min-h-0 flex-1 overflow-y-auto"><StickersPanel /></Tabs.Content>
      <Tabs.Content value="audio" className="min-h-0 flex-1 overflow-y-auto"><AudioPanel /></Tabs.Content>
      <Tabs.Content value="filters" className="min-h-0 flex-1 overflow-y-auto"><FiltersTab /></Tabs.Content>
      <Tabs.Content value="effects" className="min-h-0 flex-1 overflow-y-auto"><EffectsTab /></Tabs.Content>
      <Tabs.Content value="transitions" className="min-h-0 flex-1 overflow-y-auto"><TransitionsTab /></Tabs.Content>
      <Tabs.Content value="ai" className="min-h-0 flex-1 overflow-y-auto"><AiPanel /></Tabs.Content>
      <Tabs.Content value="styles" className="min-h-0 flex-1 overflow-y-auto"><StylesPanel /></Tabs.Content>
    </Tabs.Root>
  );
}
