'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Pause, Play, SkipBack, SplitSquareHorizontal } from 'lucide-react';
import { ADJUST_EFFECT_ID, effectDefinition, FILTER_EFFECT_ID, filterPreset, transitionDefinition } from '@reelai/effects-library';
import { clipAt } from '@reelai/timeline-engine';
import { aspectRatioValue, formatPrecise, outputDimensions, type MediaAsset, type MediaId, type ProjectSettings, type Timeline } from '@reelai/shared-types';
import { Button } from '@/components/ui/button';
import { useMediaUrls } from '@/hooks/use-media-urls';
import { cn } from '@/lib/cn';
import { TimelinePlayer, type PlayerMedia } from '@/lib/editor/player';
import type { PlaybackClock } from '@/lib/playback-clock';
import { usePlayhead } from '@/hooks/use-playhead';
import { useEditor, useEditorContext } from './editor-context';

interface PreviewCanvasProps {
  timeline: Timeline;
  media: readonly MediaAsset[];
  settings: Pick<ProjectSettings, 'aspectRatio' | 'resolution'>;
  clock: PlaybackClock;
  onPlayer?: (player: TimelinePlayer | null) => void;
  onPlaying?: (playing: boolean) => void;
  className?: string;
  testId?: string;
}

function mediaIdsIn(timeline: Timeline): MediaId[] {
  const ids = new Set<MediaId>();
  for (const t of timeline.tracks) for (const c of t.clips) if (c.kind === 'media') ids.add(c.mediaId);
  return [...ids];
}

/**
 * The rendered preview: a canvas the TimelinePlayer composites into, sized to
 * the project's aspect ratio within whatever space it is given. Its hidden
 * media elements live inside it so they are released with it.
 */
export function PreviewCanvas({ timeline, media, settings, clock, onPlayer, onPlaying, className, testId = 'edit-preview' }: PreviewCanvasProps) {
  const outer = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const mediaRoot = useRef<HTMLDivElement>(null);
  const [player, setPlayer] = useState<TimelinePlayer | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const ids = useMemo(() => mediaIdsIn(timeline), [timeline]);
  const urls = useMediaUrls(ids);
  const ratio = aspectRatioValue(settings.aspectRatio);
  const output = outputDimensions(settings.aspectRatio, settings.resolution);
  const callbacks = useRef({ onPlayer, onPlaying });
  useEffect(() => {
    callbacks.current = { onPlayer, onPlaying };
  });

  useEffect(() => {
    if (!canvasHost.current || !mediaRoot.current) return;
    // A fresh canvas per player: destroying a player releases its WebGL
    // context, and a canvas whose context was released can never draw again.
    // Reusing one (React remounts effects in development) showed a blank,
    // "context lost" preview.
    const canvas = document.createElement('canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Preview');
    canvas.className = 'absolute inset-0 size-full';
    canvasHost.current.append(canvas);
    let p: TimelinePlayer;
    try {
      p = new TimelinePlayer(canvas, mediaRoot.current, clock, (playing) => callbacks.current.onPlaying?.(playing));
    } catch (error) {
      canvas.remove();
      queueMicrotask(() => setFailure(error instanceof Error ? error.message : String(error)));
      return;
    }
    queueMicrotask(() => setPlayer(p));
    callbacks.current.onPlayer?.(p);
    return () => {
      callbacks.current.onPlayer?.(null);
      p.destroy();
      canvas.remove();
      setPlayer(null);
    };
  }, [clock]);

  useEffect(() => {
    player?.setOutput(output.width, output.height);
  }, [player, output.width, output.height]);

  useEffect(() => {
    player?.setTimeline(timeline);
  }, [player, timeline]);

  useEffect(() => {
    if (!player || !urls) return;
    const byId = new Map(media.map((m) => [m.id, m]));
    const map = new Map<MediaId, PlayerMedia>();
    for (const [id, url] of urls) {
      const asset = byId.get(id);
      if (asset) map.set(id, { url, kind: asset.kind, durationSec: asset.metadata.durationSec });
    }
    player.setMedia(map);
  }, [player, urls, media]);

  // Fit the frame to the available space at the project's aspect ratio.
  useEffect(() => {
    const box = outer.current;
    if (!box || !frame.current) return;
    const fit = () => {
      const { width, height } = box.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      const w = Math.min(width, height * ratio);
      const h = w / ratio;
      frame.current!.style.width = `${Math.floor(w)}px`;
      frame.current!.style.height = `${Math.floor(h)}px`;
      player?.setViewport(w, h, window.devicePixelRatio || 1);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [ratio, player]);

  return (
    <div ref={outer} className={cn('flex min-h-0 items-center justify-center', className)}>
      <div ref={frame} className="relative overflow-hidden rounded-xs bg-black shadow-glow" data-testid={testId} data-renderer={player?.compositor.kind ?? 'none'}>
        <div ref={canvasHost} className="absolute inset-0" />
        <div ref={mediaRoot} aria-hidden className="pointer-events-none absolute left-0 top-0 size-px overflow-hidden opacity-0" />
        {!urls && !failure ? <div className="skeleton absolute inset-0" /> : null}
        {failure ? <p role="alert" className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-danger">{failure}</p> : null}
        {urls && ids.length === 0 ? <p className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-fg-subtle">Add a clip to the timeline to see it here.</p> : null}
      </div>
    </div>
  );
}

interface TransportProps {
  player: TimelinePlayer | null;
  clock: PlaybackClock;
  playing: boolean;
  duration: number;
  fps: number;
  /** Extra controls on the right. */
  children?: React.ReactNode;
}

/** Play, pause, frame step and time readout. The time updates from the clock without re-rendering. */
export function PreviewTransport({ player, clock, playing, duration, fps, children }: TransportProps) {
  const timeRef = useRef<HTMLSpanElement>(null);
  useEffect(
    () =>
      clock.subscribe((t) => {
        if (timeRef.current) timeRef.current.textContent = formatPrecise(t);
      }),
    [clock],
  );
  const step = (frames: number) => {
    player?.pause();
    clock.seek(Math.round((clock.time + frames / fps) * fps) / fps);
  };
  return (
    <div className="flex items-center gap-1.5">
      <Button size="icon-sm" variant="ghost" aria-label="Back to start" onClick={() => clock.seek(0)} disabled={!player}>
        <SkipBack />
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="Previous frame" onClick={() => step(-1)} disabled={!player}>
        <ChevronLeft />
      </Button>
      <Button size="icon-sm" variant="primary" aria-label={playing ? 'Pause preview' : 'Play preview'} disabled={!player || duration <= 0} onClick={() => player?.toggle()}>
        {playing ? <Pause /> : <Play />}
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="Next frame" onClick={() => step(1)} disabled={!player}>
        <ChevronRight />
      </Button>
      <span className="ml-1 font-mono text-xs text-fg">
        <span ref={timeRef} data-testid="preview-time">0:00.0</span>
        <span className="text-fg-subtle"> / {formatPrecise(duration)}</span>
      </span>
      <span className="ml-auto flex items-center gap-2">
        {children}
        {player ? (
          <span className="text-2xs text-fg-subtle" title={player.compositor.kind === 'webgl2' ? 'Rendered with WebGL2' : 'WebGL2 is unavailable, so the preview uses Canvas2D and some effects are approximated'}>
            {player.compositor.kind === 'webgl2' ? 'WebGL2' : 'Canvas2D (simplified effects)'}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** Shown while playback runs below full resolution to stay smooth. */
export function QualityBadge({ player }: { player: TimelinePlayer | null }) {
  const [quality, setQuality] = useState(1);
  useEffect(() => player?.onQualityChange(setQuality), [player]);
  if (quality >= 1) return null;
  return (
    <span className="rounded-full border border-line px-1.5 py-0.5 text-2xs text-fg-subtle" title="Playback lowers the preview resolution to stay smooth. Paused frames and the export are always full quality." data-testid="preview-quality">
      Smooth playback · {Math.round(quality * 100)}%
    </span>
  );
}

/** Hold to see the original, without filters, adjustments and effects. */
export function CompareButton({ player }: { player: TimelinePlayer | null }) {
  const { store } = useEditorContext();
  const comparing = useEditor((s) => s.comparing);
  const set = (on: boolean) => {
    player?.setBypass(on);
    store.getState().setComparing(on);
  };
  return (
    <Button
      size="sm"
      variant={comparing ? 'secondary' : 'ghost'}
      className="h-7 px-2 text-2xs"
      disabled={!player}
      aria-pressed={comparing}
      title="Hold to compare with the original (or press \)"
      onPointerDown={() => set(true)}
      onPointerUp={() => set(false)}
      onPointerLeave={() => comparing && set(false)}
      onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && set(true)}
      onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && set(false)}
    >
      <SplitSquareHorizontal /> Compare
    </Button>
  );
}

interface LookChip {
  key: string;
  label: string;
  tone: 'filter' | 'effect' | 'transition' | 'global';
}

/** Filters, effects and transitions showing at a time, for the preview's overlay. */
export function activeLooks(timeline: Timeline, t: number, selectedId: string | null): LookChip[] {
  const out: LookChip[] = [];
  for (const track of timeline.tracks) {
    if (track.hidden) continue;
    const clip = clipAt(track, t);
    if (!clip) continue;
    const local = t - clip.start;
    const whole = clip.kind === 'adjustment';
    const mine = clip.id === selectedId;
    for (const e of clip.effects) {
      if (!e.enabled || e.intensity.value <= 0) continue;
      if (e.range && (local < e.range.start || local > e.range.end)) continue;
      if (e.effectId === FILTER_EFFECT_ID) {
        const preset = typeof e.params.preset === 'string' ? filterPreset(e.params.preset) : null;
        if (preset) out.push({ key: `${clip.id}:${e.id}`, label: `${whole ? 'Whole video: ' : mine ? '' : ''}${preset.name} ${Math.round(e.intensity.value * 100)}%`, tone: whole ? 'global' : 'filter' });
      } else if (e.effectId === ADJUST_EFFECT_ID) {
        if (Object.values(e.params).some((v) => typeof v === 'number' && v !== 0)) out.push({ key: `${clip.id}:${e.id}`, label: whole ? 'Whole video: adjusted' : 'Colour adjusted', tone: whole ? 'global' : 'filter' });
      } else {
        const def = effectDefinition(e.effectId);
        if (def) out.push({ key: `${clip.id}:${e.id}`, label: def.name, tone: 'effect' });
      }
    }
    if (clip.transitionIn && local < clip.transitionIn.durationSec) {
      const def = transitionDefinition(clip.transitionIn.transitionId);
      if (def) out.push({ key: `${clip.id}:tr`, label: `${def.name} ${clip.transitionIn.durationSec.toFixed(1)}s`, tone: 'transition' });
    }
  }
  return out;
}

const CHIP_TONE: Record<LookChip['tone'], string> = {
  filter: 'border-accent/60 bg-accent/30',
  global: 'border-cyan/60 bg-cyan/25',
  effect: 'border-warning/60 bg-warning/25',
  transition: 'border-success/60 bg-success/25',
};

/**
 * What is applied to the frame on screen: filters, colour adjustments,
 * effects and a running transition, as chips over the preview. Updates with
 * the playhead (throttled) and after every edit, so it confirms each change.
 */
export function ActiveLooks() {
  const { clock } = useEditorContext();
  const timeline = useEditor((s) => s.timeline);
  const selectedId = useEditor((s) => s.selection.clipId);
  const comparing = useEditor((s) => s.comparing);
  const t = usePlayhead(clock, 150);
  const chips = useMemo(() => activeLooks(timeline, t, selectedId), [timeline, t, selectedId]);
  if (comparing) {
    return (
      <div className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded-full border border-line-strong bg-black/70 px-2 py-0.5 text-2xs font-semibold text-fg" role="status" data-testid="compare-badge">
        Original · looks off
      </div>
    );
  }
  if (!chips.length) return null;
  return (
    <ul className="pointer-events-none absolute left-2 top-2 flex max-w-[60%] flex-wrap gap-1" aria-label="Applied at the playhead" data-testid="active-looks">
      {chips.slice(0, 6).map((c) => (
        <li key={c.key} className={cn('flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm', CHIP_TONE[c.tone])}>
          <Check className="size-2.5" aria-hidden /> {c.label}
        </li>
      ))}
      {chips.length > 6 ? <li className="rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] text-white">+{chips.length - 6}</li> : null}
    </ul>
  );
}
