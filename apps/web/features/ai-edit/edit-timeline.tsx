'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { formatDuration, formatPrecise, type AudioAnalysis, type EditDecision, type EditPlan, type MediaClip } from '@reelai/shared-types';
import { useObjectUrl } from '@/hooks/use-object-url';
import { cn } from '@/lib/cn';
import type { PlaybackClock } from '@/lib/playback-clock';
import { SECTION_STYLES } from '@/features/analysis/section-styles';
import { effectName, transitionName } from './labels';
import { useFrame } from './use-ai-edit';

interface EditTimelineProps {
  plan: EditPlan;
  music: AudioAnalysis | null;
  clock: PlaybackClock;
  selectedId: string | null;
  onSelect: (id: string) => void;
  range: { from: number; to: number } | null;
  onRange: (range: { from: number; to: number } | null) => void;
}

function ShotBlock({ decision, clip, duration, selected, onSelect }: { decision: EditDecision; clip: MediaClip | undefined; duration: number; selected: boolean; onSelect: () => void }) {
  const { data } = useFrame(decision.mediaId, (decision.sourceStart + decision.sourceEnd) / 2, 120);
  const url = useObjectUrl(data);
  const left = (decision.start / duration) * 100;
  const width = ((decision.end - decision.start) / duration) * 100;
  const effects = clip?.effects ?? [];
  const label = `Shot at ${formatPrecise(decision.start)}, ${(decision.end - decision.start).toFixed(1)} s${decision.status === 'accepted' ? ', accepted' : ''}${
    effects.length ? `, effects: ${effects.map((e) => effectName(e.effectId)).join(', ')}` : ''
  }${clip?.transitionIn ? `, ${transitionName(clip.transitionIn.transitionId)} in` : ''}`;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={label}
      aria-pressed={selected}
      className={cn(
        'absolute inset-y-0 overflow-hidden border-r-2 border-bg bg-panel-3 bg-cover bg-center transition-[box-shadow] focus-visible:z-10',
        selected && 'z-10 ring-2 ring-accent-soft ring-inset',
        decision.status === 'accepted' && 'shadow-[inset_0_-3px_0_var(--color-success)]',
      )}
      style={{ left: `${left}%`, width: `${width}%`, backgroundImage: url ? `url(${url})` : undefined }}
    >
      {clip?.transitionIn ? <span aria-hidden className="absolute inset-y-0 left-0 w-2 bg-gradient-to-r from-cyan/70 to-transparent" /> : null}
      {effects.length ? (
        <span aria-hidden className="absolute bottom-1 left-1 flex gap-0.5">
          {effects.map((e) => <span key={e.id} className="size-1.5 rounded-full bg-warning shadow-[0_0_4px_var(--color-warning)]" />)}
        </span>
      ) : null}
    </button>
  );
}

/**
 * Overview of the AI edit: song sections, shots with thumbnails, beats and
 * drops. Click a shot to select it and jump to it. Drag in the bottom lane to
 * select a range to regenerate. The playhead follows the preview through the
 * shared clock, without re-rendering.
 */
export function EditTimeline({ plan, music, clock, selectedId, onSelect, range, onRange }: EditTimelineProps) {
  const head = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const duration = plan.durationSec;
  const pct = (t: number) => `${(t / duration) * 100}%`;
  const clips = new Map(
    (plan.timeline.tracks.find((t) => t.kind === 'video')?.clips ?? []).filter((c): c is MediaClip => c.kind === 'media').map((c) => [c.aiDecisionId, c]),
  );

  useEffect(() => clock.subscribe((t) => {
    if (head.current) head.current.style.left = `${(t / duration) * 100}%`;
  }), [clock, duration]);

  const timeAt = (event: PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.min(duration, Math.max(0, ((event.clientX - rect.left) / rect.width) * duration));
  };

  const sections = music ? music.sections.map((s) => ({ ...s, start: s.start - plan.musicStart, end: s.end - plan.musicStart })).filter((s) => s.end > 0 && s.start < duration) : [];
  const beatMarkers = plan.timeline.markers.filter((m) => m.kind === 'beat' || m.kind === 'strong-beat');
  const drops = plan.timeline.markers.filter((m) => m.kind === 'bass-drop');
  const shown = drag ?? range;
  const ticks = Array.from({ length: Math.floor(duration / 5) + 1 }, (_, i) => i * 5);

  return (
    <div className="select-none space-y-1" aria-label="Edit timeline" role="group">
      <div className="relative h-4 text-2xs text-fg-subtle" aria-hidden>
        {ticks.map((t) => (
          <span key={t} className="absolute -translate-x-1/2 font-mono" style={{ left: pct(t) }}>{formatDuration(t)}</span>
        ))}
      </div>
      <div className="relative overflow-hidden rounded-sm border border-line bg-bg-raised">
        {sections.length ? (
          <div className="relative h-4" aria-hidden>
            {sections.map((s) => (
              <div
                key={s.start}
                className="absolute inset-y-0 overflow-hidden whitespace-nowrap border-r border-bg px-1 text-[9px] leading-4"
                style={{ left: pct(Math.max(0, s.start)), width: pct(Math.min(duration, s.end) - Math.max(0, s.start)), background: SECTION_STYLES[s.kind].fill, color: SECTION_STYLES[s.kind].text }}
              >
                {SECTION_STYLES[s.kind].label}
              </div>
            ))}
          </div>
        ) : null}
        <div className="relative h-16">
          {plan.decisions.map((d) => (
            <ShotBlock key={d.id} decision={d} clip={clips.get(d.id)} duration={duration} selected={d.id === selectedId} onSelect={() => { onSelect(d.id); clock.seek(d.start); }} />
          ))}
        </div>
        <div className="relative h-3" aria-hidden>
          {beatMarkers.map((m) => (
            <span key={m.time} className={cn('absolute bottom-0 w-px', m.kind === 'strong-beat' ? 'h-3 bg-fg-muted' : 'h-1.5 bg-fg-subtle')} style={{ left: pct(m.time) }} />
          ))}
        </div>
        <div
          className="relative h-5 cursor-crosshair border-t border-line bg-panel/60"
          title="Drag to select a range to regenerate"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const t = timeAt(e);
            setDrag({ from: t, to: t });
          }}
          onPointerMove={(e) => drag && setDrag({ from: drag.from, to: timeAt(e) })}
          onPointerUp={(e) => {
            if (!drag) return;
            const to = timeAt(e);
            const from = Math.min(drag.from, to);
            const end = Math.max(drag.from, to);
            setDrag(null);
            if (end - from < 0.3) {
              onRange(null);
              clock.seek(from);
            } else onRange({ from, to: end });
          }}
        >
          <span className="pointer-events-none absolute inset-0 flex items-center px-2 text-[10px] text-fg-subtle">drag to select a range</span>
        </div>
        {drops.map((m) => (
          <span key={m.time} aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-cyan shadow-[0_0_6px_var(--color-cyan)]" style={{ left: pct(m.time) }} />
        ))}
        {shown ? (
          <div aria-hidden className="pointer-events-none absolute inset-y-0 border-x border-accent-soft bg-accent/20" style={{ left: pct(shown.from), width: pct(shown.to - shown.from) }} />
        ) : null}
        <div ref={head} aria-hidden className="pointer-events-none absolute inset-y-0 z-20 w-px bg-fg shadow-[0_0_8px_var(--color-accent)]" />
      </div>
    </div>
  );
}
