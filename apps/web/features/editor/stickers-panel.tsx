'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { drawSticker, ensureFonts, STICKER_CATEGORIES, STICKER_DEFINITIONS, type StickerDefinition } from '@reelai/render-engine';
import type { Timeline, TrackId } from '@reelai/shared-types';
import { createStickerClip, createTrack, insertClip, setSticker, type EditContext } from '@reelai/timeline-engine';
import { cn } from '@/lib/cn';
import { useEditor, useEditorContext } from './editor-context';

const IDENTITY = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, crop: { top: 0, right: 0, bottom: 0, left: 0 } };
const STICKER_SEC = 3;

/** A sticker drawn by the real renderer; animates while hovered. */
export const StickerPreview = memo(function StickerPreview({ sticker, playing }: { sticker: StickerDefinition; playing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    let raf = 0;
    const started = performance.now();
    const draw = (local: number) => {
      const canvas = ref.current;
      if (!alive || !canvas) return;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      // Scale so the 28%-of-short-edge sticker fills most of the tile.
      drawSticker(ctx, { kind: 'sticker', key: sticker.id, stickerId: sticker.id, local, duration: 999, transform: { ...IDENTITY, scale: 3 } }, canvas.width, canvas.height, 1);
    };
    void ensureFonts().then(() => {
      if (!playing) return draw(1.2);
      const loop = () => {
        draw((performance.now() - started) / 1000);
        raf = requestAnimationFrame(loop);
      };
      loop();
    });
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [sticker, playing]);
  return <canvas ref={ref} width={96} height={96} aria-hidden className="mx-auto block size-16" />;
});

/** The overlay track stickers go on, created if none has room at [at, at + duration). */
function stickerTrack(tl: Timeline, at: number, duration: number, ctx: EditContext): { timeline: Timeline; trackId: TrackId } {
  const fits = tl.tracks.find((t) => t.kind === 'overlay' && !t.locked && t.name.startsWith('Stickers') && t.clips.every((c) => c.start + c.duration <= at + 1e-6 || c.start >= at + duration - 1e-6));
  if (fits) return { timeline: tl, trackId: fits.id };
  const n = tl.tracks.filter((t) => t.kind === 'overlay' && t.name.startsWith('Stickers')).length;
  return createTrack(tl, 'overlay', ctx, { name: n ? `Stickers ${n + 1}` : 'Stickers' });
}

/** Animated vector stickers. Click to add at the playhead, or to swap the selected sticker. */
export function StickersPanel() {
  const { store, clock } = useEditorContext();
  const [hover, setHover] = useState<string | null>(null);
  const timeline = useEditor((s) => s.timeline);
  const selectedId = useEditor((s) => s.selection.clipId);
  const selected = selectedId ? timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === selectedId && c.kind === 'sticker') : undefined;

  const add = (sticker: StickerDefinition) => {
    if (selected?.kind === 'sticker') {
      store.getState().apply(`Swap sticker to ${sticker.name}`, (tl) => setSticker(tl, selected.id, sticker.id));
      return;
    }
    let added: string | null = null;
    const at = clock.time;
    const ok = store.getState().apply(`Add sticker ${sticker.name}`, (tl, ctx) => {
      const { timeline: out, trackId } = stickerTrack(tl, at, STICKER_SEC, ctx);
      const clip = createStickerClip(sticker.id, at, STICKER_SEC, ctx);
      added = clip.id;
      return insertClip(out, trackId, clip, at, ctx);
    });
    if (ok && added) {
      store.getState().select(added);
      // Show it in its settled pose: at its first frame it has not popped in yet.
      clock.seek(at + 0.5);
    }
  };

  return (
    <div className="space-y-3 p-3">
      <p className="text-2xs text-fg-subtle">
        {selected ? 'A sticker is selected: click another to swap it.' : 'Click to add at the playhead. Move, resize, rotate and animate it in the inspector.'}
      </p>
      {STICKER_CATEGORIES.map((cat) => (
        <section key={cat} aria-label={`${cat} stickers`} className="space-y-1">
          <h3 className="text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">{cat}</h3>
          <ul className="grid grid-cols-4 gap-1">
            {STICKER_DEFINITIONS.filter((s) => s.category === cat).map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-label={`${selected ? 'Swap to' : 'Add'} sticker ${s.name}`}
                  title={s.name}
                  aria-pressed={selected?.kind === 'sticker' && selected.stickerId === s.id}
                  onClick={() => add(s)}
                  onPointerEnter={() => setHover(s.id)}
                  onPointerLeave={() => setHover((h) => (h === s.id ? null : h))}
                  className={cn('w-full rounded-sm bg-bg-raised p-1 hover:bg-panel-3', selected?.kind === 'sticker' && selected.stickerId === s.id && 'ring-1 ring-accent')}
                >
                  <StickerPreview sticker={s} playing={hover === s.id} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
