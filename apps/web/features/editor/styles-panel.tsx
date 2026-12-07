'use client';

import { memo, useEffect, useRef } from 'react';
import { Type } from 'lucide-react';
import { CAPTION_TEMPLATES, captionTemplate, filterPreset, LOOK_TEMPLATES, scaledStyle, transitionDefinition, type CaptionTemplate, type LookTemplate } from '@reelai/effects-library';
import { drawText, ensureFonts } from '@reelai/render-engine';
import { outputDimensions } from '@reelai/shared-types';
import {
  CAPTIONS_TRACK_ID,
  createTextClip,
  createTrack,
  insertClip,
  restyleCaptions,
  setGlobalFilter,
  setTransitionsOnCuts,
  timelineDuration,
  type EditContext,
} from '@reelai/timeline-engine';
import type { Timeline } from '@reelai/shared-types';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { useEditor, useEditorContext } from './editor-context';

const SAMPLE = 'Golden hour hits different';

/** A caption template drawn by the real text renderer, at a moment when its animation shows. */
const TemplatePreview = memo(function TemplatePreview({ template }: { template: CaptionTemplate }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    void ensureFonts().then(() => {
      const canvas = ref.current;
      if (!alive || !canvas) return;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#1b2040';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const words = SAMPLE.split(' ').map((text, i) => ({ text, start: i * 0.4, end: i * 0.4 + 0.35 }));
      drawText(
        ctx,
        { kind: 'text', key: template.id, text: SAMPLE, style: scaledStyle(template, 1080, 1920), words, animation: template.animation, local: 0.95, duration: 3, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, crop: { top: 0, right: 0, bottom: 0, left: 0 } } },
        canvas.width,
        canvas.height,
        canvas.width / 1080,
      );
    });
    return () => {
      alive = false;
    };
  }, [template]);
  return <canvas ref={ref} width={240} height={110} aria-hidden className="block w-full rounded-xs" />;
});

function mainTrackId(tl: Timeline): string | null {
  return (tl.tracks.find((t) => t.kind === 'video' && t.magnetic) ?? tl.tracks.find((t) => t.kind === 'video'))?.id ?? null;
}

/** Applies a look in one undo step: whole-video filter, caption style, and a transition on every cut. */
function applyLook(tl: Timeline, look: LookTemplate, size: { width: number; height: number }, ctx: EditContext): Timeline {
  let out = setGlobalFilter(tl, look.filterPresetId, look.filterAmount, Math.max(0.1, timelineDuration(tl)), ctx);
  const template = captionTemplate(look.captionTemplateId);
  out = restyleCaptions(out, scaledStyle(template, size.width, size.height), template.animation, template.id, Math.round(template.positionY * size.height));
  const main = mainTrackId(out);
  if (main) out = setTransitionsOnCuts(out, main, look.transitionId);
  return out;
}

/** Caption styles, whole-edit looks, and titles. */
export function StylesPanel() {
  const { store, project, clock } = useEditorContext();
  const timeline = useEditor((s) => s.timeline);
  const current = useEditor((s) => s.captionTemplateId);
  const hasCaptions = timeline.tracks.some((t) => t.id === CAPTIONS_TRACK_ID && t.clips.length > 0);
  const size = outputDimensions(project.settings.aspectRatio, project.settings.resolution);

  const pickCaption = (t: CaptionTemplate) => {
    store.getState().setCaptionTemplate(t.id);
    if (hasCaptions) store.getState().apply(`Caption style: ${t.name}`, (tl) => restyleCaptions(tl, scaledStyle(t, size.width, size.height), t.animation, t.id, Math.round(t.positionY * size.height)));
  };

  const addTitle = () => {
    const t = captionTemplate('boxed');
    store.getState().apply('Add title', (tl, ctx) => {
      let out = tl;
      let track = out.tracks.find((x) => x.kind === 'text' && x.id !== CAPTIONS_TRACK_ID);
      if (!track) {
        const created = createTrack(out, 'text', ctx, { name: 'Titles' });
        out = created.timeline;
        track = out.tracks.find((x) => x.id === created.trackId)!;
      }
      const clip = createTextClip('Your title', clock.time, 3, { ...scaledStyle(t, size.width, size.height), fontSize: Math.round(scaledStyle(t, size.width, size.height).fontSize * 1.3), fontWeight: 800 }, ctx, { y: Math.round(-0.3 * size.height), animation: 'pop' });
      return insertClip(out, track.id, clip, clock.time, ctx);
    });
  };

  return (
    <div className="space-y-5 p-3">
      <section aria-label="Caption styles" className="space-y-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Caption styles</h3>
        <p className="text-2xs text-fg-subtle">{hasCaptions ? 'Click to restyle every caption.' : 'Used when you generate captions on the AI tab.'}</p>
        <ul className="grid grid-cols-2 gap-1.5">
          {CAPTION_TEMPLATES.map((t) => (
            <li key={t.id}>
              <button type="button" aria-pressed={current === t.id} aria-label={`Caption style ${t.name}`} title={t.description} onClick={() => pickCaption(t)} className={cn('w-full space-y-1 rounded-sm p-1 text-left hover:bg-panel-3', current === t.id && 'bg-accent/15 ring-1 ring-accent')}>
                <TemplatePreview template={t} />
                <span className="block truncate text-[10px] text-fg-muted">{t.name}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Looks" className="space-y-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Looks</h3>
        <p className="text-2xs text-fg-subtle">A filter for the whole video, a caption style and a transition on every cut, in one step.</p>
        <ul className="space-y-1.5">
          {LOOK_TEMPLATES.map((look) => (
            <li key={look.id}>
              <button
                type="button"
                aria-label={`Look ${look.name}`}
                onClick={() => {
                  store.getState().setCaptionTemplate(look.captionTemplateId);
                  store.getState().apply(`Look: ${look.name}`, (tl, ctx) => applyLook(tl, look, size, ctx));
                }}
                className="flex w-full items-center gap-2 rounded-sm border border-line bg-bg-raised p-2 text-left hover:border-line-strong"
              >
                <span aria-hidden className="size-9 shrink-0 rounded-xs" style={{ background: `linear-gradient(135deg, ${look.swatch[0]}, ${look.swatch[1]})` }} />
                <span className="min-w-0">
                  <span className="block text-xs text-fg">{look.name}</span>
                  <span className="block truncate text-2xs text-fg-subtle">
                    {filterPreset(look.filterPresetId ?? '')?.name ?? 'No filter'} · {captionTemplate(look.captionTemplateId).name} captions · {look.transitionId ? transitionDefinition(look.transitionId)?.name : 'cuts'}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Text" className="space-y-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Text</h3>
        <Button size="sm" variant="secondary" className="w-full" onClick={addTitle}><Type /> Add title at playhead</Button>
      </section>
    </div>
  );
}
