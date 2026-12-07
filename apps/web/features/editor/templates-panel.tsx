'use client';

import { useState } from 'react';
import { LayoutTemplate, Undo2 } from 'lucide-react';
import { filterPreset, REEL_TEMPLATES, transitionDefinition, type ReelTemplate } from '@reelai/effects-library';
import { outputDimensions } from '@reelai/shared-types';
import { applyReelTemplate } from '@reelai/timeline-engine';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { toast } from '@/stores/toast-store';
import { useEditor, useEditorContext } from './editor-context';

const CATEGORIES = ['All', 'Trending', 'Travel', 'Story', 'Promo', 'Mood'] as const;

/** The template's shot rhythm: one bar per shot, as wide as it is long; marks for titles and transitions. */
function Rhythm({ template }: { template: ReelTemplate }) {
  const total = template.slots.reduce((a, s) => a + s.duration, 0);
  return (
    <div className="flex h-3 w-full gap-px overflow-hidden rounded-[2px]" aria-hidden>
      {template.slots.map((s, i) => (
        <span
          key={i}
          className={cn('relative h-full', s.text ? 'bg-white/80' : 'bg-white/35')}
          style={{ width: `${(s.duration / total) * 100}%` }}
          title={`${s.duration}s${s.transition ? ` · ${transitionDefinition(s.transition)?.name}` : ''}${s.text ? ` · “${s.text.content}”` : ''}`}
        >
          {i > 0 && s.transition ? <span className="absolute inset-y-0 left-0 w-0.5 bg-cyan" /> : null}
        </span>
      ))}
    </div>
  );
}

/** Ready-made reel structures your clips are poured into. */
export function TemplatesPanel() {
  const { store, media, project } = useEditorContext();
  const timeline = useEditor((s) => s.timeline);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const videos = media.filter((m) => m.kind === 'video');
  const size = outputDimensions(project.settings.aspectRatio, project.settings.resolution);
  const mainHasClips = timeline.tracks.some((t) => t.kind === 'video' && t.magnetic && t.clips.length > 0);
  const hasMusic = timeline.tracks.some((t) => t.kind === 'audio' && t.clips.length > 0);
  const list = category === 'All' ? REEL_TEMPLATES : REEL_TEMPLATES.filter((t) => t.category === category);

  const apply = (template: ReelTemplate) => {
    if (mainHasClips && confirm !== template.id) {
      setConfirm(template.id);
      return;
    }
    setConfirm(null);
    const ok = store.getState().apply(`Template: ${template.name}`, (tl, ctx) =>
      applyReelTemplate(tl, template, videos.map((v) => ({ mediaId: v.id, durationSec: v.metadata.durationSec })), size, ctx, { muteClipAudio: hasMusic }),
    );
    if (ok) {
      setApplied(template.id);
      toast.success(`${template.name} applied with ${Math.min(videos.length, template.slots.length)} of your clips. Press ⌘Z to undo.`);
    }
  };

  return (
    <div className="space-y-3 p-3">
      <p className="text-2xs text-fg-subtle">
        {videos.length
          ? `Pours your ${videos.length} clip${videos.length === 1 ? '' : 's'} into a ready-made edit: shot lengths, transitions, effects, titles and a look. Your music, captions and overlays stay.`
          : 'Add video clips on the project page to use a template.'}
      </p>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Template categories">
        {CATEGORIES.map((c) => (
          <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className={cn('rounded-full border border-line px-2 py-0.5 text-2xs text-fg-muted hover:border-line-strong', category === c && 'border-accent bg-accent/15 text-fg')}>
            {c}
          </button>
        ))}
      </div>
      <ul className="space-y-2" aria-label="Reel templates">
        {list.map((t) => {
          const total = t.slots.reduce((a, s) => a + s.duration, 0);
          return (
            <li key={t.id}>
              <div className={cn('overflow-hidden rounded-sm border border-line bg-bg-raised', applied === t.id && 'border-accent ring-1 ring-accent')}>
                <div className="space-y-2 p-2.5" style={{ background: `linear-gradient(135deg, ${t.swatch[0]}cc, ${t.swatch[1]}99)` }}>
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-white drop-shadow">{t.name}</span>
                    <span className="rounded-full bg-black/40 px-1.5 py-0.5 font-mono text-[10px] text-white">{total.toFixed(0)}s · {t.slots.length} shots</span>
                  </div>
                  <Rhythm template={t} />
                </div>
                <div className="space-y-2 p-2.5">
                  <p className="text-2xs text-fg-muted">{t.description}</p>
                  <p className="text-[10px] text-fg-subtle">{t.filterPresetId ? filterPreset(t.filterPresetId)?.name : 'No filter'} · {new Set(t.slots.map((s) => s.transition).filter(Boolean)).size} transition styles · {t.slots.filter((s) => s.text).length} titles</p>
                  {confirm === t.id ? (
                    <div className="flex gap-1.5">
                      <Button size="sm" variant="primary" className="flex-1" onClick={() => apply(t)}>Replace main track</Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
                    </div>
                  ) : (
                    <Button size="sm" variant={applied === t.id ? 'secondary' : 'primary'} className="w-full" disabled={!videos.length} aria-label={`Use template ${t.name}`} onClick={() => apply(t)}>
                      {applied === t.id ? <><Undo2 /> Applied: use again</> : <><LayoutTemplate /> Use template</>}
                    </Button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
