'use client';

import { memo, type PointerEvent as ReactPointerEvent } from 'react';
import { AudioLines, Palette, SlidersHorizontal, Smile, Sparkles } from 'lucide-react';
import { stickerDefinition } from '@reelai/render-engine';
import { filterPreset, transitionDefinition, effectDefinition, FILTER_EFFECT_ID, ADJUST_EFFECT_ID } from '@reelai/effects-library';
import { formatPrecise, type Clip, type MediaAsset } from '@reelai/shared-types';
import { useObjectUrl } from '@/hooks/use-object-url';
import { cn } from '@/lib/cn';
import { useFrame } from '@/features/ai-edit/use-ai-edit';

export type DragMode = 'move' | 'start' | 'end';

interface ClipBlockProps {
  clip: Clip;
  asset: MediaAsset | undefined;
  pxPerSec: number;
  selected: boolean;
  locked: boolean;
  /** Position while being dragged, in seconds. */
  preview: { start: number; duration: number; offsetY: number } | null;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>, clip: Clip, mode: DragMode) => void;
  onSelect: (clip: Clip) => void;
}

function keyframeTimes(clip: Clip): number[] {
  const t = clip.transform;
  const times = new Set<number>();
  for (const n of [t.x, t.y, t.scale, t.rotation, t.opacity, ...(clip.kind === 'media' ? [clip.volume] : [])]) for (const k of n.keyframes) times.add(k.time);
  return [...times].sort((a, b) => a - b);
}

function describe(clip: Clip, asset: MediaAsset | undefined): string {
  const name = clip.kind === 'adjustment' ? 'Adjustment layer' : clip.kind === 'text' ? `Text "${clip.text.slice(0, 40)}"` : clip.kind === 'sticker' ? `Sticker ${stickerDefinition(clip.stickerId)?.name ?? ''}` : asset?.name ?? 'Missing media';
  const parts = [`${name}, ${formatPrecise(clip.start)} to ${formatPrecise(clip.start + clip.duration)}`];
  if (clip.kind === 'media' && clip.speed !== 1) parts.push(`${clip.speed}× speed`);
  const filter = clip.effects.find((e) => e.effectId === FILTER_EFFECT_ID);
  if (filter && typeof filter.params.preset === 'string') parts.push(`filter ${filterPreset(filter.params.preset)?.name ?? 'unknown'}`);
  const fx = clip.effects.filter((e) => e.effectId !== FILTER_EFFECT_ID && e.effectId !== ADJUST_EFFECT_ID);
  if (fx.length) parts.push(`effects: ${fx.map((e) => effectDefinition(e.effectId)?.name ?? e.effectId).join(', ')}`);
  if (clip.transitionIn) parts.push(`${transitionDefinition(clip.transitionIn.transitionId)?.name ?? 'transition'} in`);
  return parts.join(', ');
}

function Thumbnail({ asset, time }: { asset: MediaAsset; time: number }) {
  const { data } = useFrame(asset.id, time, 120);
  const url = useObjectUrl(data);
  return url ? <span aria-hidden className="absolute inset-0 bg-repeat-x opacity-80" style={{ backgroundImage: `url(${url})`, backgroundSize: 'auto 100%' }} /> : null;
}

/** One clip on the timeline: thumbnail, name, effect and transition markers, trim handles. */
export const ClipBlock = memo(function ClipBlock({ clip, asset, pxPerSec, selected, locked, preview, onPointerDown, onSelect }: ClipBlockProps) {
  const start = preview?.start ?? clip.start;
  const duration = preview?.duration ?? clip.duration;
  const width = Math.max(2, duration * pxPerSec);
  const isVideo = clip.kind === 'media' && asset?.kind === 'video';
  const isAudio = clip.kind === 'media' && asset?.kind === 'audio';
  const filter = clip.effects.find((e) => e.effectId === FILTER_EFFECT_ID);
  const fx = clip.effects.filter((e) => e.effectId !== FILTER_EFFECT_ID && e.effectId !== ADJUST_EFFECT_ID);
  const label = clip.kind === 'adjustment' ? 'Adjustment' : clip.kind === 'text' ? clip.text : clip.kind === 'sticker' ? stickerDefinition(clip.stickerId)?.name ?? 'Sticker' : asset?.name ?? 'Missing media';
  const filterName = filter && filter.enabled && typeof filter.params.preset === 'string' ? filterPreset(filter.params.preset)?.name ?? null : null;
  const hold = typeof clip.transitionIn?.params.holdSec === 'number' ? clip.transitionIn.params.holdSec : 0;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={describe(clip, asset)}
      aria-pressed={selected}
      data-clip-id={clip.id}
      onPointerDown={(e) => onPointerDown(e, clip, 'move')}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          onSelect(clip);
        }
      }}
      className={cn(
        'group absolute inset-y-1 select-none overflow-hidden rounded-xs border text-left outline-none focus-visible:ring-2 focus-visible:ring-cyan',
        locked ? 'cursor-not-allowed' : 'cursor-grab active:cursor-grabbing',
        isAudio ? 'border-cyan/40 bg-cyan/15' : clip.kind === 'adjustment' ? 'border-accent/50 bg-accent/20' : clip.kind === 'text' ? 'border-warning/50 bg-warning/15' : clip.kind === 'sticker' ? 'border-pink-400/50 bg-pink-400/15' : 'border-line-strong bg-panel-3',
        filterName && !selected && 'border-accent/70',
        selected && 'z-10 border-accent-soft shadow-glow',
        preview && 'z-20 opacity-90 shadow-glow',
      )}
      style={{ left: start * pxPerSec, width, transform: preview?.offsetY ? `translateY(${preview.offsetY}px)` : undefined }}
    >
      {isVideo && asset && clip.kind === 'media' ? <Thumbnail asset={asset} time={clip.sourceStart + Math.min(0.5, (clip.sourceEnd - clip.sourceStart) / 2)} /> : null}
      {isAudio ? <AudioLines aria-hidden className="absolute right-1 top-1/2 size-4 -translate-y-1/2 text-cyan/60" /> : null}
      {clip.kind === 'adjustment' ? <SlidersHorizontal aria-hidden className="absolute right-1 top-1/2 size-3.5 -translate-y-1/2 text-accent-soft/70" /> : null}
      {clip.kind === 'sticker' ? <Smile aria-hidden className="absolute right-1 top-1/2 size-3.5 -translate-y-1/2 text-pink-300/80" /> : null}
      {clip.transitionIn ? (
        <span
          aria-hidden
          title={`${transitionDefinition(clip.transitionIn.transitionId)?.name ?? 'Transition'} ${clip.transitionIn.durationSec.toFixed(2)}s${hold ? `, ${hold.toFixed(2)}s pause` : ''}`}
          className="absolute inset-y-0 left-0 border-r border-success/80 bg-gradient-to-r from-success/70 to-success/10"
          style={{ width: Math.max(4, clip.transitionIn.durationSec * pxPerSec) }}
        >
          {hold > 0 ? <span className="absolute inset-y-1 bg-black/50" style={{ left: ((clip.transitionIn.durationSec - hold) / 2) * pxPerSec, width: Math.max(2, hold * pxPerSec) }} /> : null}
        </span>
      ) : null}
      <span className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-1 truncate bg-gradient-to-b from-black/70 to-transparent px-1.5 pt-0.5 text-[10px] font-medium text-fg">
        <span className="truncate">{label}</span>
        {clip.kind === 'media' && clip.speed !== 1 ? <span className="shrink-0 rounded-[2px] bg-black/60 px-0.5 font-mono text-warning">{clip.speed}×</span> : null}
        {filterName ? (
          <span className="flex shrink-0 items-center gap-0.5 rounded-[2px] bg-accent px-1 text-white" data-testid="clip-filter-badge">
            <Palette className="size-2.5" aria-hidden /> {filterName}
          </span>
        ) : null}
        {fx.length ? (
          <span className="flex shrink-0 items-center gap-0.5 rounded-[2px] bg-warning/80 px-1 text-black" title={fx.map((e) => effectDefinition(e.effectId)?.name ?? e.effectId).join(', ')}>
            <Sparkles className="size-2.5" aria-hidden /> {fx.length}
          </span>
        ) : null}
      </span>
      {fx.map((e) =>
        e.range ? (
          <span
            key={e.id}
            aria-hidden
            className={cn('pointer-events-none absolute bottom-0.5 h-1 rounded-full', e.enabled ? 'bg-warning shadow-[0_0_4px_var(--color-warning)]' : 'bg-fg-subtle')}
            style={{ left: e.range.start * pxPerSec, width: Math.max(4, (e.range.end - e.range.start) * pxPerSec) }}
          />
        ) : (
          <span key={e.id} aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0.5 h-0.5 bg-warning/60" />
        ),
      )}
      {selected
        ? keyframeTimes(clip).map((t) => (
            <span key={t} aria-hidden className="pointer-events-none absolute bottom-2 size-1.5 -translate-x-1/2 rotate-45 bg-cyan" style={{ left: t * pxPerSec }} />
          ))
        : null}
      {!locked ? (
        <>
          <span
            aria-hidden
            data-handle="start"
            onPointerDown={(e) => onPointerDown(e, clip, 'start')}
            className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize bg-fg/0 transition-colors hover:bg-accent-soft group-aria-pressed:bg-accent-soft/60"
          />
          <span
            aria-hidden
            data-handle="end"
            onPointerDown={(e) => onPointerDown(e, clip, 'end')}
            className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-fg/0 transition-colors hover:bg-accent-soft group-aria-pressed:bg-accent-soft/60"
          />
        </>
      ) : null}
    </div>
  );
});
