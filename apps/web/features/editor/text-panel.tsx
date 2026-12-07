'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { Type } from 'lucide-react';
import { TEXT_PRESETS, textPresetStyle, type TextPreset } from '@reelai/effects-library';
import { drawText, ensureFonts } from '@reelai/render-engine';
import { outputDimensions, type Timeline, type TrackId } from '@reelai/shared-types';
import { CAPTIONS_TRACK_ID, createTextClip, createTrack, insertClip, type EditContext } from '@reelai/timeline-engine';
import { Button } from '@/components/ui/button';
import { fieldBase } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { useEditorContext } from './editor-context';

const IDENTITY = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, crop: { top: 0, right: 0, bottom: 0, left: 0 } };

/**
 * A text preset drawn by the real text renderer. While hovered it plays its
 * animation in a loop; otherwise it shows a settled frame.
 */
export const TextPresetPreview = memo(function TextPresetPreview({ preset, text, playing }: { preset: TextPreset; text?: string; playing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    let raf = 0;
    const started = performance.now();
    const draw = (local: number) => {
      const canvas = ref.current;
      if (!alive || !canvas) return;
      const ctx = canvas.getContext('2d')!;
      const g = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      g.addColorStop(0, '#1b2040');
      g.addColorStop(1, '#2a1a3d');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      drawText(
        ctx,
        { kind: 'text', key: preset.id, text: text || preset.sample, style: textPresetStyle(preset, 1080, 1920), words: [], animation: preset.animation, local, duration: preset.durationSec, transform: IDENTITY },
        canvas.width,
        canvas.height,
        canvas.width / 1080,
      );
    };
    void ensureFonts().then(() => {
      if (!playing) return draw(preset.durationSec * 0.7);
      const loop = () => {
        const cycle = preset.durationSec + 0.4;
        draw(((performance.now() - started) / 1000) % cycle);
        raf = requestAnimationFrame(loop);
      };
      loop();
    });
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [preset, text, playing]);
  return <canvas ref={ref} width={240} height={120} aria-hidden className="block w-full rounded-xs" />;
});

/** A free text track for titles (not the captions track), created if missing. */
export function ensureTitlesTrack(tl: Timeline, ctx: EditContext): { timeline: Timeline; trackId: TrackId } {
  const track = tl.tracks.find((x) => x.kind === 'text' && x.id !== CAPTIONS_TRACK_ID && !x.locked);
  if (track) return { timeline: tl, trackId: track.id };
  return createTrack(tl, 'text', ctx, { name: 'Titles' });
}

/** Animated title presets and custom text. */
export function TextPanel() {
  const { store, project, clock } = useEditorContext();
  const size = outputDimensions(project.settings.aspectRatio, project.settings.resolution);
  const [custom, setCustom] = useState('');
  const [hover, setHover] = useState<string | null>(null);

  const add = (preset: TextPreset) => {
    let added: string | null = null;
    const at = clock.time;
    const ok = store.getState().apply(`Add text: ${preset.name}`, (tl, ctx) => {
      const { timeline, trackId } = ensureTitlesTrack(tl, ctx);
      const clip = createTextClip(custom.trim() || preset.sample, at, preset.durationSec, textPresetStyle(preset, size.width, size.height), ctx, {
        y: Math.round(preset.positionY * size.height),
        animation: preset.animation,
      });
      added = clip.id;
      return insertClip(timeline, trackId, clip, at, ctx);
    });
    if (ok && added) {
      store.getState().select(added);
      // Show it after its entrance animation: at its first frame most styles are still hidden.
      clock.seek(at + Math.min(0.8, preset.durationSec / 2));
    }
  };

  return (
    <div className="space-y-3 p-3">
      <label className="block space-y-1">
        <span className="text-2xs text-fg-subtle">Your text (optional)</span>
        <input className={cn(fieldBase, 'h-8 text-xs')} placeholder="Type, then pick a style" value={custom} maxLength={200} onChange={(e) => setCustom(e.target.value)} />
      </label>
      <p className="text-2xs text-fg-subtle">Click a style to add it at the playhead. Hover to see its animation. Edit the font, colour, spacing, animation and timing in the inspector.</p>
      <ul className="grid grid-cols-2 gap-1.5" aria-label="Text styles">
        {TEXT_PRESETS.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              aria-label={`Add text style ${p.name}`}
              onClick={() => add(p)}
              onPointerEnter={() => setHover(p.id)}
              onPointerLeave={() => setHover((h) => (h === p.id ? null : h))}
              onFocus={() => setHover(p.id)}
              onBlur={() => setHover((h) => (h === p.id ? null : h))}
              className="w-full space-y-1 rounded-sm p-1 text-left hover:bg-panel-3 focus-visible:ring-1 focus-visible:ring-accent"
            >
              <TextPresetPreview preset={p} text={custom.trim() || undefined} playing={hover === p.id} />
              <span className="block truncate text-[10px] text-fg-muted">{p.name}</span>
            </button>
          </li>
        ))}
      </ul>
      <Button size="sm" variant="secondary" className="w-full" onClick={() => add(TEXT_PRESETS[1]!)}><Type /> Add plain text</Button>
    </div>
  );
}
