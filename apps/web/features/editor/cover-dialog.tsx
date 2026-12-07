'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, ImageIcon, Loader2, Trash2 } from 'lucide-react';
import { TEXT_PRESETS, textPresetStyle } from '@reelai/effects-library';
import { drawText, ensureFonts } from '@reelai/render-engine';
import { aspectRatioValue, formatPrecise, outputDimensions } from '@reelai/shared-types';
import { timelineDuration } from '@reelai/timeline-engine';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { fieldBase } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import { cn } from '@/lib/cn';
import { downloadBlob, safeFilename } from '@/lib/download';
import { describeError } from '@/lib/import-pipeline';
import { toast } from '@/stores/toast-store';
import { useEditor, useEditorContext } from './editor-context';

/** Text styles that read well on a still cover. */
const COVER_PRESETS = TEXT_PRESETS.filter((p) => ['headline', 'elegant', 'impact', 'label', 'neon-sign', 'quote', 'pixel', 'subtitle'].includes(p.id));
const IDENTITY = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, crop: { top: 0, right: 0, bottom: 0, left: 0 } };

/** Draws the cover title over a frame, as the saved cover will show it. */
function compose(frame: HTMLCanvasElement, title: string, presetId: string, titleY: number, out: HTMLCanvasElement): void {
  out.width = frame.width;
  out.height = frame.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(frame, 0, 0);
  if (!title.trim()) return;
  const preset = COVER_PRESETS.find((p) => p.id === presetId) ?? COVER_PRESETS[0]!;
  // Settled pose: past any entrance animation, before the exit.
  drawText(
    ctx,
    { kind: 'text', key: 'cover', text: title.trim(), style: textPresetStyle(preset, frame.width, frame.height), words: [], animation: preset.animation === 'letters' || preset.animation === 'words' || preset.animation === 'rise' ? 'none' : preset.animation, local: 1.5, duration: 100, transform: { ...IDENTITY, y: titleY * frame.height } },
    frame.width,
    frame.height,
    1,
  );
}

/**
 * Custom cover (thumbnail): pick a frame of the edit, add a title, save. The
 * cover shows on the project card, and the export page offers it as a download.
 */
export function CoverDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { player, clock, session, project } = useEditorContext();
  const timeline = useEditor((s) => s.timeline);
  const duration = timelineDuration(timeline);
  const existing = session.project.cover ?? null;
  const [time, setTime] = useState(() => Math.min(duration, existing?.time ?? clock.time));
  const [title, setTitle] = useState(existing?.title ?? '');
  const [presetId, setPresetId] = useState(existing?.titlePresetId ?? 'headline');
  const [titleY, setTitleY] = useState(-0.2);
  const [busy, setBusy] = useState<'frame' | 'saving' | null>('frame');
  const frame = useRef<HTMLCanvasElement | null>(null);
  /** Bumped when a new frame arrives, so the preview recomposes with the current title. */
  const [frameTick, setFrameTick] = useState(0);
  const preview = useRef<HTMLCanvasElement>(null);
  const [openedAt] = useState(() => clock.time);
  const size = outputDimensions(project.settings.aspectRatio, project.settings.resolution);

  // Grab the frame at `time` (debounced while the slider moves).
  useEffect(() => {
    if (!player) return;
    let cancelled = false;
    const id = setTimeout(async () => {
      setBusy('frame');
      try {
        await ensureFonts();
        const grabbed = await player.captureFrame(time);
        if (cancelled) return;
        frame.current = grabbed;
        setFrameTick((n) => n + 1);
      } catch (error) {
        if (!cancelled) toast.error(describeError(error));
      } finally {
        if (!cancelled) setBusy(null);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [player, time]);

  useEffect(() => {
    if (frame.current && preview.current) compose(frame.current, title, presetId, titleY, preview.current);
  }, [title, presetId, titleY, frameTick]);

  // Put the playhead back where it was.
  useEffect(() => () => clock.seek(openedAt), [clock, openedAt]);

  const toBlob = () =>
    new Promise<Blob>((resolve, reject) => {
      if (!frame.current) return reject(new Error('The frame is not ready yet.'));
      const out = document.createElement('canvas');
      compose(frame.current, title, presetId, titleY, out);
      out.toBlob((b) => (b ? resolve(b) : reject(new Error('The cover could not be encoded.'))), 'image/jpeg', 0.9);
    });

  const save = async () => {
    setBusy('saving');
    try {
      await session.saveCover(await toBlob(), { time, title: title.trim() || null, titlePresetId: title.trim() ? presetId : null });
      toast.success('Cover saved. It shows on the project card and on the export page.');
      onOpenChange(false);
    } catch (error) {
      toast.error(describeError(error));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('saving');
    try {
      await session.saveCover(null, null);
      toast.success('Custom cover removed.');
      onOpenChange(false);
    } catch (error) {
      toast.error(describeError(error));
    } finally {
      setBusy(null);
    }
  };

  const ratio = aspectRatioValue(project.settings.aspectRatio);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Cover" description="Choose the frame people see before they press play, and add a title." className="w-[min(94vw,720px)]">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="relative mx-auto w-full max-w-[280px] overflow-hidden rounded-sm border border-line bg-black" style={{ aspectRatio: String(ratio) }}>
          <canvas ref={preview} width={size.width} height={size.height} className="absolute inset-0 size-full" aria-label="Cover preview" role="img" data-testid="cover-preview" />
          {busy === 'frame' ? <Loader2 className="absolute right-2 top-2 size-4 animate-spin text-white" aria-label="Loading frame" /> : null}
        </div>
        <div className="space-y-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-2xs text-fg-muted">
              <span>Frame</span>
              <span className="font-mono">{formatPrecise(time)}</span>
            </div>
            <Slider label="Cover frame time" value={time} min={0} max={Math.max(0.1, duration - 0.05)} step={1 / project.settings.fps} valueText={formatPrecise(time)} onChange={setTime} />
            <Button size="sm" variant="ghost" className="h-6 px-1.5 text-2xs" onClick={() => setTime(Math.min(duration, openedAt))}>Use playhead ({formatPrecise(openedAt)})</Button>
          </div>
          <label className="block space-y-1">
            <span className="text-2xs text-fg-muted">Title (optional)</span>
            <input className={cn(fieldBase, 'h-8 text-xs')} value={title} maxLength={80} placeholder="e.g. 3 days in Lisbon" onChange={(e) => setTitle(e.target.value)} />
          </label>
          {title.trim() ? (
            <>
              <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Title style">
                {COVER_PRESETS.map((p) => (
                  <button key={p.id} type="button" role="radio" aria-checked={presetId === p.id} onClick={() => setPresetId(p.id)} className={cn('rounded-full border border-line px-2 py-0.5 text-2xs text-fg-muted', presetId === p.id && 'border-accent bg-accent/15 text-fg')}>
                    {p.name}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2">
                <span className="text-2xs text-fg-muted">Position</span>
                <Slider label="Title position" value={titleY * 100} min={-45} max={45} step={1} valueText={`${Math.round(titleY * 100)} percent from centre`} onChange={(v) => setTitleY(v / 100)} />
              </div>
            </>
          ) : null}
          <div className="flex flex-wrap gap-1.5 pt-1">
            <Button size="sm" variant="primary" disabled={busy !== null} onClick={() => void save()}>
              {busy === 'saving' ? <Loader2 className="animate-spin" /> : <ImageIcon />} Save cover
            </Button>
            <Button size="sm" variant="secondary" disabled={busy !== null} onClick={async () => downloadBlob(await toBlob(), safeFilename(`${project.name} cover`, 'jpg'))}>
              <Download /> Download
            </Button>
            {existing ? (
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void remove()}>
                <Trash2 /> Remove
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
