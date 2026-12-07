'use client';

import { useMemo, useRef, useState } from 'react';
import { Captions, Crop, Loader2, X } from 'lucide-react';
import { CAPTION_TEMPLATES } from '@reelai/effects-library';
import { MODELS } from '@reelai/ml-engine';
import { formatPrecise, outputDimensions, toAppError, type MediaClip, type TextClip } from '@reelai/shared-types';
import { CAPTIONS_TRACK_ID, findClip, setCaptions, setReframe, updateText } from '@reelai/timeline-engine';
import { Button } from '@/components/ui/button';
import { fieldBase } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/cn';
import { generateCaptions, type SpeechSource } from '@/lib/ml/captions';
import { needsReframe, reframeClip, type ReframeMode } from '@/lib/ml/reframe';
import { getServices } from '@/lib/services';
import { toast } from '@/stores/toast-store';
import { useEditor, useEditorContext } from './editor-context';

const LANGUAGES: [string, string][] = [
  ['', 'Detect automatically'], ['english', 'English'], ['spanish', 'Spanish'], ['french', 'French'], ['german', 'German'], ['portuguese', 'Portuguese'],
  ['italian', 'Italian'], ['hindi', 'Hindi'], ['japanese', 'Japanese'], ['korean', 'Korean'], ['chinese', 'Chinese'], ['arabic', 'Arabic'], ['dutch', 'Dutch'],
];

interface Busy {
  label: string;
  fraction: number | null;
  detail: string;
}

const radio = (on: boolean) => cn('rounded-xs px-2 py-1.5 text-left text-2xs text-fg-muted', on && 'bg-accent/20 text-fg shadow-glow');

function CaptionsSection() {
  const { store, ml, requestModel, project, media } = useEditorContext();
  const timeline = useEditor((s) => s.timeline);
  const templateId = useEditor((s) => s.captionTemplateId);
  const captions = useMemo(() => (timeline.tracks.find((t) => t.id === CAPTIONS_TRACK_ID)?.clips ?? []).filter((c): c is TextClip => c.kind === 'text'), [timeline]);
  const [source, setSource] = useState<SpeechSource>('mix');
  const [modelId, setModelId] = useState(MODELS[0]!.id);
  const [language, setLanguage] = useState('');
  const [busy, setBusy] = useState<Busy | null>(null);
  const abort = useRef<AbortController | null>(null);
  const speechModels = MODELS.filter((m) => m.task === 'speech');
  const multilingual = speechModels.find((m) => m.id === modelId)?.multilingual ?? false;

  const run = async () => {
    if (!(await requestModel(modelId))) return;
    const controller = new AbortController();
    abort.current = controller;
    setBusy({ label: 'Preparing the sound', fraction: null, detail: '' });
    try {
      const out = outputDimensions(project.settings.aspectRatio, project.settings.resolution);
      const result = await generateCaptions({
        ml, timeline: store.getState().timeline, media, modelId, source, language: language || null, templateId, output: out, signal: controller.signal,
        onProgress: (p) => setBusy({ label: p.phase === 'audio' ? 'Preparing the sound' : p.phase === 'model' ? 'Loading the speech model' : 'Recognising speech', fraction: p.fraction, detail: p.detail }),
      });
      store.getState().apply('Generate captions', () => result.timeline);
      toast.success(`Added ${result.captions} captions from ${result.words.length} words.`);
    } catch (error) {
      const e = toAppError(error);
      if (e.code !== 'cancelled') toast.error(e.message);
    } finally {
      abort.current = null;
      setBusy(null);
    }
  };

  return (
    <section aria-label="Captions" className="space-y-2.5">
      <h3 className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted"><Captions className="size-3.5" aria-hidden /> Captions</h3>
      <p className="text-2xs text-fg-subtle">Speech is recognised on this device with Whisper. Nothing is uploaded.</p>
      <div role="radiogroup" aria-label="Speech from" className="grid grid-cols-2 gap-1 rounded-sm border border-line bg-bg-raised p-0.5">
        {([['mix', 'Everything you hear'], ['clips', "Video clips' own sound"]] as const).map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={source === v} className={radio(source === v)} onClick={() => setSource(v)}>{l}</button>
        ))}
      </div>
      <label className="block space-y-1">
        <span className="text-2xs text-fg-subtle">Speech model</span>
        <select className={cn(fieldBase, 'h-7 text-xs')} value={modelId} onChange={(e) => setModelId(e.target.value)}>
          {speechModels.map((m) => <option key={m.id} value={m.id}>{m.label} · about {m.approxMB} MB</option>)}
        </select>
      </label>
      {multilingual ? (
        <label className="block space-y-1">
          <span className="text-2xs text-fg-subtle">Language</span>
          <select className={cn(fieldBase, 'h-7 text-xs')} value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      ) : null}
      <label className="block space-y-1">
        <span className="text-2xs text-fg-subtle">Style</span>
        <select aria-label="Caption style" className={cn(fieldBase, 'h-7 text-xs')} value={templateId} onChange={(e) => store.getState().setCaptionTemplate(e.target.value)}>
          {CAPTION_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      {busy ? (
        <div className="space-y-1.5" aria-live="polite">
          <div className="flex items-center justify-between text-2xs">
            <span className="flex items-center gap-1.5 text-fg"><Loader2 className="size-3 animate-spin" aria-hidden /> {busy.label}</span>
            <span className="font-mono text-fg-subtle">{busy.detail}</span>
          </div>
          <Progress value={busy.fraction} label={busy.label} />
          <Button size="sm" variant="outline" className="w-full" onClick={() => abort.current?.abort()}>Cancel</Button>
        </div>
      ) : (
        <Button variant="primary" className="w-full" onClick={() => void run()}>
          <Captions /> {captions.length ? 'Regenerate captions' : 'Generate captions'}
        </Button>
      )}
      {captions.length ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-2xs text-fg-subtle">{captions.length} captions. Edit the words here or on the timeline.</span>
            <Button size="sm" variant="ghost" className="h-6 px-1.5 text-2xs" onClick={() => store.getState().apply('Remove captions', (tl) => setCaptions(tl, []))}><X /> Remove</Button>
          </div>
          <ul className="max-h-64 space-y-1 overflow-y-auto pr-1" aria-label="Caption list">
            {captions.map((c) => (
              <li key={c.id} className="flex items-center gap-1.5">
                <span className="w-12 shrink-0 font-mono text-[10px] text-fg-subtle">{formatPrecise(c.start)}</span>
                <input
                  aria-label={`Caption at ${formatPrecise(c.start)}`}
                  className={cn(fieldBase, 'h-7 flex-1 text-xs')}
                  defaultValue={c.text}
                  key={c.text}
                  onBlur={(e) => e.target.value.trim() && e.target.value !== c.text && store.getState().apply('Edit caption', (tl) => updateText(tl, c.id, { text: e.target.value.trim() }))}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function ReframeSection() {
  const { store, ml, requestModel, project, mediaById } = useEditorContext();
  const timeline = useEditor((s) => s.timeline);
  const selectedId = useEditor((s) => s.selection.clipId);
  const [mode, setMode] = useState<ReframeMode>('ai');
  const [busy, setBusy] = useState<Busy | null>(null);
  const abort = useRef<AbortController | null>(null);
  const out = outputDimensions(project.settings.aspectRatio, project.settings.resolution);
  const candidates = useMemo(
    () => timeline.tracks.filter((t) => (t.kind === 'video' || t.kind === 'overlay') && !t.locked).flatMap((t) => t.clips).filter((c): c is MediaClip => c.kind === 'media' && !!mediaById.get(c.mediaId) && mediaById.get(c.mediaId)!.kind === 'video' && needsReframe(mediaById.get(c.mediaId)!, out)),
    [timeline, mediaById, out],
  );
  const selected = selectedId ? candidates.find((c) => c.id === selectedId) ?? null : null;

  const run = async (clips: MediaClip[]) => {
    if (mode === 'ai' && !(await requestModel('yolos-tiny'))) return;
    const controller = new AbortController();
    abort.current = controller;
    const { repo } = await getServices();
    const tally = { detection: 0, motion: 0, none: 0 };
    const results: { clipId: string; x: MediaClip['transform']['x'] | null; y: MediaClip['transform']['y'] | null }[] = [];
    const subjects = new Set<string>();
    try {
      for (const [i, clip] of clips.entries()) {
        const asset = mediaById.get(clip.mediaId)!;
        const label = `Clip ${i + 1} of ${clips.length}`;
        setBusy({ label, fraction: null, detail: '' });
        const outcome = await reframeClip({
          ml: mode === 'ai' ? ml : null, modelId: 'yolos-tiny', mode, clip, asset, analysis: await repo.getVideoAnalysis(clip.mediaId), output: out, signal: controller.signal,
          onProgress: (p) => setBusy({ label: `${label}: ${p.phase === 'frames' ? 'reading frames' : p.phase === 'model' ? 'loading the detector' : 'finding the subject'}`, fraction: p.fraction, detail: p.detail }),
        });
        tally[outcome.basis] += 1;
        if (outcome.subject) subjects.add(outcome.subject);
        if (outcome.result.x || outcome.result.y) results.push({ clipId: clip.id, x: outcome.result.x, y: outcome.result.y });
      }
      // One undo step for the whole run; clips removed meanwhile are skipped.
      store.getState().apply(clips.length > 1 ? 'Auto reframe clips' : 'Auto reframe', (tl) =>
        results.reduce((acc, r) => (findClip(acc, r.clipId) ? setReframe(acc, r.clipId, r.x, r.y) : acc), tl),
      );
      const parts = [
        tally.detection ? `followed ${[...subjects].join(', ') || 'the subject'} in ${tally.detection}` : '',
        tally.motion ? `used motion analysis in ${tally.motion}` : '',
        tally.none ? `found nothing to follow in ${tally.none} (analyse the clips first for basic mode)` : '',
      ].filter(Boolean);
      toast.success(`Reframed: ${parts.join('; ')}.`);
    } catch (error) {
      const e = toAppError(error);
      if (e.code !== 'cancelled') toast.error(e.message);
    } finally {
      abort.current = null;
      setBusy(null);
    }
  };

  return (
    <section aria-label="Auto reframe" className="space-y-2.5">
      <h3 className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted"><Crop className="size-3.5" aria-hidden /> Auto reframe</h3>
      <p className="text-2xs text-fg-subtle">Keeps the subject in frame when the {project.settings.aspectRatio} crop hides part of a clip. The result is position keyframes you can adjust.</p>
      <div role="radiogroup" aria-label="Reframe using" className="grid grid-cols-2 gap-1 rounded-sm border border-line bg-bg-raised p-0.5">
        {([['ai', 'AI subject detection'], ['basic', 'Basic (motion analysis)']] as const).map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={mode === v} className={radio(mode === v)} onClick={() => setMode(v)}>{l}</button>
        ))}
      </div>
      {mode === 'ai' ? <p className="text-2xs text-fg-subtle">Finds people, animals and objects with YOLOS Tiny (about 10 MB, on this device). It does not detect faces specifically.</p> : null}
      {busy ? (
        <div className="space-y-1.5" aria-live="polite">
          <span className="flex items-center gap-1.5 text-2xs text-fg"><Loader2 className="size-3 animate-spin" aria-hidden /> {busy.label}</span>
          <Progress value={busy.fraction} label={busy.label} />
          <Button size="sm" variant="outline" className="w-full" onClick={() => abort.current?.abort()}>Cancel</Button>
        </div>
      ) : candidates.length === 0 ? (
        <p className="text-2xs text-fg-subtle">No clip on the timeline is cropped by this aspect ratio, so there is nothing to reframe.</p>
      ) : (
        <div className="grid grid-cols-2 gap-1.5">
          <Button size="sm" variant="secondary" disabled={!selected} title={selected ? undefined : 'Select a cropped video clip first'} onClick={() => selected && void run([selected])}>Selected clip</Button>
          <Button size="sm" variant="secondary" onClick={() => void run(candidates)}>All {candidates.length} clips</Button>
        </div>
      )}
    </section>
  );
}

/** AI tools that run on this device: captions from speech, and subject-following reframing. */
export function AiPanel() {
  return (
    <div className="space-y-5 p-3">
      <CaptionsSection />
      <div className="h-px bg-line" />
      <ReframeSection />
    </div>
  );
}
