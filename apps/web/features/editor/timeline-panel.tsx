'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { DropdownMenu } from 'radix-ui';
import { Copy, Eye, EyeOff, Film, Type, Lock, LockOpen, Magnet, Mic, Music2, Smile, Plus, Scissors, SlidersHorizontal, Trash2, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react';
import { formatDuration, formatPrecise, type Clip, type Track } from '@reelai/shared-types';
import { acceptsClip, moveClip, removeTrack, snapClipStart, snapPoints, snapTime, timelineDuration, trimBounds, trimClip, updateTrack } from '@reelai/timeline-engine';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { BASE_PX_PER_SEC } from '@/stores/editor-store';
import { ClipBlock, type DragMode } from './clip-block';
import { addTrack, deleteSelected, duplicateSelected, splitAtPlayhead } from './editor-actions';
import { useEditor, useEditorContext } from './editor-context';

const HEADER_W = 196;
const SNAP_PX = 8;
const ROW_H: Record<Track['kind'], number> = { video: 56, overlay: 56, text: 40, audio: 44, effect: 34 };

interface Drag {
  clipId: string;
  mode: DragMode;
  x0: number;
  y0: number;
  start0: number;
  duration0: number;
  trackId0: string;
  start: number;
  duration: number;
  trackId: string;
  snap: number | null;
  moved: boolean;
  /** Vertical offset to the target lane, for the drag preview. */
  offsetY: number;
}

/** Tracks top to bottom: visual layers with the top layer first, then audio. */
function displayOrder(tracks: readonly Track[]): Track[] {
  const visual = tracks.filter((t) => t.kind !== 'audio').reverse();
  return [...visual, ...tracks.filter((t) => t.kind === 'audio')];
}

function tickStep(pxPerSec: number): number {
  for (const s of [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120]) if (s * pxPerSec >= 70) return s;
  return 300;
}

function TrackHeader({ track }: { track: Track }) {
  const { store } = useEditorContext();
  const apply = (label: string, patch: Parameters<typeof updateTrack>[2]) => store.getState().apply(label, (tl) => updateTrack(tl, track.id, patch));
  const Icon = track.kind === 'audio' ? (track.name.startsWith('Voiceover') ? Mic : Music2) : track.kind === 'effect' ? SlidersHorizontal : track.kind === 'text' ? Type : track.kind === 'overlay' && track.name.startsWith('Stickers') ? Smile : Film;
  const visual = track.kind !== 'audio';
  const audible = track.kind !== 'effect' && track.kind !== 'text';
  return (
    <div className="sticky left-0 z-30 flex h-full shrink-0 items-center gap-1 border-r border-line bg-panel px-2" style={{ width: HEADER_W }}>
      <Icon className={cn('size-3.5 shrink-0', track.kind === 'audio' ? 'text-cyan' : track.kind === 'effect' ? 'text-accent-soft' : 'text-fg-subtle')} aria-hidden />
      <span className="min-w-0 flex-1 truncate text-2xs font-medium text-fg" title={track.name}>
        {track.name}
        {track.magnetic ? <span className="sr-only"> (main track)</span> : null}
      </span>
      {visual ? (
        <Button size="icon-sm" variant="ghost" className="size-6" aria-label={`${track.hidden ? 'Show' : 'Hide'} track ${track.name}`} aria-pressed={track.hidden} onClick={() => apply(track.hidden ? 'Show track' : 'Hide track', { hidden: !track.hidden })}>
          {track.hidden ? <EyeOff /> : <Eye />}
        </Button>
      ) : null}
      {audible ? (
        <Button size="icon-sm" variant="ghost" className="size-6" aria-label={`${track.muted ? 'Unmute' : 'Mute'} track ${track.name}`} aria-pressed={track.muted} onClick={() => apply(track.muted ? 'Unmute track' : 'Mute track', { muted: !track.muted })}>
          {track.muted ? <VolumeX /> : <Volume2 />}
        </Button>
      ) : null}
      <Button size="icon-sm" variant="ghost" className="size-6" aria-label={`${track.locked ? 'Unlock' : 'Lock'} track ${track.name}`} aria-pressed={track.locked} onClick={() => apply(track.locked ? 'Unlock track' : 'Lock track', { locked: !track.locked })}>
        {track.locked ? <Lock /> : <LockOpen />}
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        className="size-6"
        aria-label={`Delete track ${track.name}`}
        onClick={() => store.getState().apply('Delete track', (tl) => removeTrack(tl, track.id))}
      >
        <Trash2 />
      </Button>
    </div>
  );
}

/**
 * The multi-track timeline. Drag a clip to move it (on the main track this
 * reorders), drag its edges to trim, click the ruler or an empty lane to move
 * the playhead. Edits snap to clip edges, beats, drops and the playhead (hold
 * Alt to drag freely). Ctrl or ⌘ with the wheel zooms. The playhead follows
 * the shared clock without re-rendering.
 */
export function TimelinePanel() {
  const { store, clock, mediaById } = useEditorContext();
  const timeline = useEditor((s) => s.timeline);
  const zoom = useEditor((s) => s.zoom);
  const snapping = useEditor((s) => s.snapping);
  const selectedId = useEditor((s) => s.selection.clipId);
  const px = BASE_PX_PER_SEC * zoom;
  const duration = timelineDuration(timeline);
  const contentW = (Math.max(duration, 15) + 8) * px;
  const scroller = useRef<HTMLDivElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const lanes = useRef(new Map<string, HTMLDivElement>());
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const points = useRef<number[]>([]);
  const ordered = useMemo(() => displayOrder(timeline.tracks), [timeline.tracks]);
  // Stable, so memoised clip blocks skip re-rendering when their clip did not change.
  const onSelectClip = useCallback((c: Clip) => store.getState().select(c.id), [store]);

  useEffect(
    () =>
      clock.subscribe((t) => {
        const el = playhead.current;
        if (!el) return;
        const x = HEADER_W + t * px;
        el.style.transform = `translateX(${x}px)`;
        const s = scroller.current;
        if (s && (x > s.scrollLeft + s.clientWidth - 24 || x < s.scrollLeft + HEADER_W)) {
          // Keep the playhead in view while playing or stepping.
          s.scrollLeft = Math.max(0, x - HEADER_W - 80);
        }
      }),
    [clock, px],
  );

  const timeAt = useCallback((clientX: number) => {
    const s = scroller.current!;
    const rect = s.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left + s.scrollLeft - HEADER_W) / px);
  }, [px]);

  // Ctrl/⌘ + wheel zooms around the pointer.
  useEffect(() => {
    const s = scroller.current;
    if (!s) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const t = timeAt(e.clientX);
      const before = e.clientX - s.getBoundingClientRect().left;
      const state = store.getState();
      state.setZoom(state.zoom * Math.exp(-e.deltaY * 0.002));
      const nextPx = BASE_PX_PER_SEC * store.getState().zoom;
      s.scrollLeft = Math.max(0, HEADER_W + t * nextPx - before);
    };
    s.addEventListener('wheel', onWheel, { passive: false });
    return () => s.removeEventListener('wheel', onWheel);
  }, [store, timeAt]);

  const onClipPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>, clip: Clip, mode: DragMode) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const state = store.getState();
      state.select(clip.id);
      const track = state.timeline.tracks.find((t) => t.clips.some((c) => c.id === clip.id));
      if (!track || track.locked) return;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      points.current = snapPoints(state.timeline, { playhead: clock.time, excludeClipId: clip.id });
      const d: Drag = { clipId: clip.id, mode, x0: e.clientX, y0: e.clientY, start0: clip.start, duration0: clip.duration, trackId0: track.id, start: clip.start, duration: clip.duration, trackId: track.id, snap: null, moved: false, offsetY: 0 };
      dragRef.current = d;
      setDrag(d);
    },
    [store, clock],
  );

  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = (e.clientX - d.x0) / px;
      const moved = d.moved || Math.abs(e.clientX - d.x0) > 3 || Math.abs(e.clientY - d.y0) > 3;
      const threshold = snapping && !e.altKey ? SNAP_PX / px : 0;
      const state = store.getState();
      let next: Drag = { ...d, moved };
      if (d.mode === 'move') {
        const snapped = snapClipStart(Math.max(0, d.start0 + dx), d.duration0, points.current, threshold);
        let trackId = d.trackId0;
        const clip = state.timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === d.clipId);
        for (const [id, el] of lanes.current) {
          const r = el.getBoundingClientRect();
          if (e.clientY >= r.top && e.clientY < r.bottom) {
            const track = state.timeline.tracks.find((t) => t.id === id);
            const kind = clip?.kind === 'media' ? (mediaById.get(clip.mediaId)?.kind ?? null) : null;
            if (track && clip && !track.locked && acceptsClip(track.kind, clip, kind)) trackId = id;
          }
        }
        const top = (id: string) => lanes.current.get(id)?.getBoundingClientRect().top ?? 0;
        next = { ...next, start: Math.max(0, snapped.start), trackId, snap: snapped.target, offsetY: top(trackId) - top(d.trackId0) };
      } else {
        const ctx = { media: (id: string) => { const m = mediaById.get(id); return m ? { kind: m.kind, durationSec: m.metadata.durationSec } : null; } };
        const { min, max } = trimBounds(state.timeline, d.clipId, d.mode, ctx);
        const edge = d.mode === 'start' ? d.start0 + dx : d.start0 + d.duration0 + dx;
        const s = snapTime(edge, points.current, threshold);
        const t = Math.min(max, Math.max(min, s.time));
        next = d.mode === 'start'
          ? { ...next, start: t, duration: d.start0 + d.duration0 - t, snap: s.target !== null && t === s.time ? s.target : null }
          : { ...next, duration: t - d.start0, snap: s.target !== null && t === s.time ? s.target : null };
      }
      dragRef.current = next;
      setDrag(next);
    };
    const onUp = () => {
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!d || !d.moved) return;
      const state = store.getState();
      if (d.mode === 'move') state.apply(d.trackId === d.trackId0 ? 'Move clip' : 'Move clip to another track', (tl, ctx) => moveClip(tl, d.clipId, d.trackId, d.start, ctx));
      else if (d.mode === 'start') state.apply('Trim clip start', (tl, ctx) => trimClip(tl, d.clipId, 'start', d.start, ctx));
      else state.apply('Trim clip end', (tl, ctx) => trimClip(tl, d.clipId, 'end', d.start0 + d.duration, ctx));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    window.addEventListener('pointercancel', onUp, { once: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    // Only (re)bind when a drag starts or ends.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag === null]);

  const scrub = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    clock.seek(timeAt(e.clientX));
  };

  const step = tickStep(px);
  const ticks = Array.from({ length: Math.ceil(contentW / px / step) + 1 }, (_, i) => i * step);
  const beats = timeline.markers.filter((m) => m.kind === 'beat' || m.kind === 'strong-beat');
  const accents = timeline.markers.filter((m) => m.kind === 'bass-drop' || m.kind === 'section' || m.kind === 'user');

  return (
    <section aria-label="Timeline" className="flex h-full min-h-0 flex-col bg-bg-raised">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2" role="toolbar" aria-label="Timeline tools">
        <Button size="sm" variant="ghost" onClick={() => splitAtPlayhead(store, clock.time)} title="Split at playhead (S)">
          <Scissors /> Split
        </Button>
        <Button size="sm" variant="ghost" disabled={!selectedId} onClick={() => duplicateSelected(store)} title="Duplicate (⌘D)">
          <Copy /> Duplicate
        </Button>
        <Button size="sm" variant="ghost" disabled={!selectedId} onClick={() => deleteSelected(store)} title="Delete (Del)">
          <Trash2 /> Delete
        </Button>
        <span className="mx-1 h-5 w-px bg-line" aria-hidden />
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button size="sm" variant="ghost">
              <Plus /> Track
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content sideOffset={4} className="z-50 min-w-44 rounded-sm border border-line-strong bg-panel-2 p-1 shadow-panel">
              {([['video', 'Video track'], ['audio', 'Audio track'], ['effect', 'Adjustment track']] as const).map(([kind, label]) => (
                <DropdownMenu.Item key={kind} onSelect={() => addTrack(store, kind)} className="cursor-pointer rounded-xs px-2 py-1.5 text-xs text-fg outline-none data-[highlighted]:bg-accent/20">
                  {label}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <Button size="sm" variant="ghost" aria-pressed={snapping} onClick={() => store.getState().setSnapping(!snapping)} title="Snap to clips, beats and the playhead. Hold Alt while dragging to ignore." className={cn(snapping && 'text-cyan')}>
          <Magnet /> Snap
        </Button>
        <span className="ml-auto flex items-center gap-1">
          <Button size="icon-sm" variant="ghost" aria-label="Zoom out" onClick={() => store.getState().setZoom(zoom / 1.5)}>
            <ZoomOut />
          </Button>
          <span className="w-10 text-center font-mono text-2xs text-fg-subtle">{Math.round(zoom * 100)}%</span>
          <Button size="icon-sm" variant="ghost" aria-label="Zoom in" onClick={() => store.getState().setZoom(zoom * 1.5)}>
            <ZoomIn />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const w = (scroller.current?.clientWidth ?? 800) - HEADER_W - 24;
              store.getState().setZoom(w / Math.max(1, duration) / BASE_PX_PER_SEC);
              if (scroller.current) scroller.current.scrollLeft = 0;
            }}
          >
            Fit
          </Button>
        </span>
      </div>

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto" data-testid="timeline-scroller">
        <div className="relative" style={{ width: HEADER_W + contentW, minHeight: '100%' }}>
          {/* Ruler */}
          <div className="sticky top-0 z-40 flex h-7 border-b border-line bg-bg-raised">
            <div className="sticky left-0 z-10 flex shrink-0 items-center border-r border-line bg-bg-raised px-2 font-mono text-2xs text-fg-subtle" style={{ width: HEADER_W }}>
              {formatDuration(duration)} total
            </div>
            <div className="relative flex-1 cursor-col-resize" onPointerDown={scrub} onPointerMove={(e) => e.buttons === 1 && clock.seek(timeAt(e.clientX))} title="Click or drag to move the playhead" data-testid="timeline-ruler">
              {ticks.map((t) => (
                <span key={t} aria-hidden className="absolute bottom-0 flex h-full flex-col justify-end border-l border-line-strong/70 pl-1" style={{ left: t * px }}>
                  <span className="font-mono text-[9px] leading-3 text-fg-subtle">{step < 1 ? formatPrecise(t) : formatDuration(t)}</span>
                </span>
              ))}
              {beats.map((m) => (
                <span key={`b${m.time}`} aria-hidden className={cn('absolute bottom-0 w-px', m.kind === 'strong-beat' ? 'h-2 bg-cyan/70' : 'h-1 bg-fg-subtle/60')} style={{ left: m.time * px }} />
              ))}
            </div>
          </div>

          {ordered.length === 0 ? (
            <p className="p-6 text-xs text-fg-muted" style={{ marginLeft: HEADER_W }}>
              The timeline is empty. Add clips from the media library on the left.
            </p>
          ) : null}

          {ordered.map((track) => (
            <div key={track.id} className={cn('flex border-b border-line/70', track.hidden && 'opacity-50')} style={{ height: ROW_H[track.kind] }}>
              <TrackHeader track={track} />
              <div
                ref={(el) => {
                  if (el) lanes.current.set(track.id, el);
                  else lanes.current.delete(track.id);
                }}
                data-track-id={track.id}
                aria-label={`Track ${track.name}`}
                role="group"
                className={cn('relative flex-1', track.magnetic ? 'bg-panel/40' : 'bg-transparent', drag?.mode === 'move' && drag.trackId === track.id && drag.trackId !== drag.trackId0 && 'bg-accent/10')}
                onPointerDown={(e) => {
                  if (e.target !== e.currentTarget || e.button !== 0) return;
                  store.getState().select(null);
                  clock.seek(timeAt(e.clientX));
                }}
              >
                {track.clips.map((clip) => {
                  const dragging = drag?.clipId === clip.id && drag.moved;
                  return (
                    <ClipBlock
                      key={clip.id}
                      clip={clip}
                      asset={clip.kind === 'media' ? mediaById.get(clip.mediaId) : undefined}
                      pxPerSec={px}
                      selected={clip.id === selectedId}
                      locked={track.locked}
                      preview={dragging ? { start: drag.start, duration: drag.duration, offsetY: drag.offsetY } : null}
                      onPointerDown={onClipPointerDown}
                      onSelect={onSelectClip}
                    />
                  );
                })}
              </div>
            </div>
          ))}

          {accents.map((m) => (
            <span
              key={`${m.kind}${m.time}`}
              aria-hidden
              title={m.label ?? m.kind}
              className={cn('pointer-events-none absolute bottom-0 top-7 z-10 w-px', m.kind === 'bass-drop' ? 'bg-cyan shadow-[0_0_6px_var(--color-cyan)]' : m.kind === 'user' ? 'bg-warning/70' : 'bg-fg-subtle/30')}
              style={{ left: HEADER_W + m.time * px }}
            />
          ))}
          {drag?.snap != null ? <span aria-hidden className="pointer-events-none absolute inset-y-0 z-40 w-px bg-warning" style={{ left: HEADER_W + drag.snap * px }} /> : null}
          <div ref={playhead} aria-hidden className="pointer-events-none absolute inset-y-0 left-0 z-50 w-px bg-fg shadow-[0_0_8px_var(--color-accent)]" style={{ transform: `translateX(${HEADER_W + clock.time * px}px)` }}>
            <span className="absolute -left-1 top-0 size-2.5 rotate-45 bg-fg" />
          </div>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {drag?.moved ? `${drag.mode === 'move' ? 'Moving' : 'Trimming'} to ${formatPrecise(drag.mode === 'end' ? drag.start0 + drag.duration : drag.start)}` : ''}
      </p>
    </section>
  );
}
