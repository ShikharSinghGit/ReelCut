'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, Film, Music2, TriangleAlert } from 'lucide-react';
import {
  DEFAULT_MEDIA_LIMITS,
  DEFAULT_PROJECT_SETTINGS,
  formatDuration,
  outputDimensions,
  RESOLUTION_PRESETS,
  type ProjectSettings,
} from '@reelai/shared-types';
import { AppShell } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AUDIO_ACCEPT, VIDEO_ACCEPT } from '@/components/ui/file-button';
import { Input, Label } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { findTemplate } from '@/features/templates/project-templates';
import { queryKeys, useCapabilities } from '@/hooks/queries';
import { cn } from '@/lib/cn';
import { createProjectWithMedia, describeError } from '@/lib/import-pipeline';
import { AUTOMATION_LABELS, STYLE_LABELS } from '@/lib/labels';
import { getServices } from '@/lib/services';
import { isBusy, readyMedia, useImportStore } from '@/stores/import-store';
import { toast } from '@/stores/toast-store';
import { DropZone } from './drop-zone';
import { ImportList } from './import-list';
import { FormatStep, StyleStep } from './settings-steps';

const STEPS = [
  { id: 'media', label: 'Media' },
  { id: 'format', label: 'Format' },
  { id: 'style', label: 'Style' },
] as const;

function defaultName(): string {
  return `Reel ${new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

export function ProjectWizard() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const template = findTemplate(params.get('template'));
  const { data: caps } = useCapabilities();

  const [step, setStep] = useState(0);
  const [name, setName] = useState(() => template?.name ?? defaultName());
  const [requested, setSettings] = useState<ProjectSettings>(() => template?.settings ?? DEFAULT_PROJECT_SETTINGS);
  const [creating, setCreating] = useState<{ done: number; total: number } | null>(null);
  const [failures, setFailures] = useState<{ projectId: string; list: { name: string; message: string }[] } | null>(null);

  const items = useImportStore((s) => s.items);
  const add = useImportStore((s) => s.add);
  const remove = useImportStore((s) => s.remove);
  const retry = useImportStore((s) => s.retry);
  const reset = useImportStore((s) => s.reset);

  const videos = useMemo(() => items.filter((i) => i.role === 'video'), [items]);
  const music = useMemo(() => items.filter((i) => i.role === 'audio'), [items]);
  const ready = useMemo(() => readyMedia(items), [items]);
  const busy = isBusy(items);
  const readyVideos = ready.filter((m) => m.role === 'video');
  const readyMusic = ready.find((m) => m.role === 'audio') ?? null;
  const footage = readyVideos.reduce((sum, m) => sum + m.metadata.durationSec, 0);

  // A template or default may ask for more than this device can export. The stored choice is
  // kept, and the effective setting is clamped to the device limit.
  const settings = useMemo<ProjectSettings>(() => {
    if (!caps) return requested;
    const max = RESOLUTION_PRESETS.indexOf(caps.maxExportResolution);
    return RESOLUTION_PRESETS.indexOf(requested.resolution) > max ? { ...requested, resolution: caps.maxExportResolution } : requested;
  }, [requested, caps]);

  const update = <K extends keyof ProjectSettings>(key: K, value: ProjectSettings[K]) => setSettings((s) => ({ ...s, [key]: value }));
  const { width, height } = outputDimensions(settings.aspectRatio, settings.resolution);
  const nameValid = name.trim().length > 0;
  const canCreate = nameValid && !busy && creating === null;

  const create = async () => {
    if (!canCreate) return;
    setCreating({ done: 0, total: ready.length });
    try {
      const { repo } = await getServices();
      const result = await createProjectWithMedia(repo, name, settings, ready, (done, total) => setCreating({ done, total }));
      await qc.invalidateQueries({ queryKey: queryKeys.projects });
      void qc.invalidateQueries({ queryKey: queryKeys.storage });
      if (result.failures.length > 0) {
        setFailures({ projectId: result.projectId, list: result.failures });
        setCreating(null);
        return;
      }
      reset();
      toast.success(`Created "${name.trim()}".`);
      router.push(`/projects/${result.projectId}`);
    } catch (error) {
      toast.error(describeError(error));
      setCreating(null);
    }
  };

  return (
    <AppShell
      eyebrow={template ? `Template · ${template.name}` : 'New project'}
      title="Set up your reel"
      actions={
        <Button
          variant="ghost"
          onClick={() => {
            reset();
            router.push('/');
          }}
        >
          Cancel
        </Button>
      }
    >
      <div className="mx-auto grid max-w-[1200px] gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 rounded-md border border-line bg-panel shadow-panel">
          <nav aria-label="Setup steps" className="flex border-b border-line">
            {STEPS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(i)}
                aria-current={step === i ? 'step' : undefined}
                className={cn(
                  'relative flex flex-1 items-center justify-center gap-2 py-3 text-[13px] font-medium transition-colors',
                  step === i ? 'text-fg' : 'text-fg-subtle hover:text-fg-muted',
                )}
              >
                <span
                  className={cn(
                    'flex size-5 items-center justify-center rounded-full border font-mono text-2xs',
                    step === i ? 'border-accent bg-accent/20 text-accent-soft' : i < step ? 'border-success/50 text-success' : 'border-line-strong',
                  )}
                >
                  {i < step ? <Check className="size-3" aria-hidden /> : i + 1}
                </span>
                {s.label}
                {step === i ? <span aria-hidden className="absolute inset-x-6 -bottom-px h-0.5 rounded-full bg-gradient-to-r from-accent to-cyan" /> : null}
              </button>
            ))}
          </nav>

          <div className="p-5">
            {step === 0 ? (
              <div className="space-y-6">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-2xs font-semibold uppercase tracking-[0.14em] text-fg">Video clips</h2>
                    <span className="font-mono text-2xs text-fg-subtle">
                      {readyVideos.length}/{DEFAULT_MEDIA_LIMITS.maxVideosPerProject} · {formatDuration(footage)} footage
                    </span>
                  </div>
                  <DropZone
                    label="Drop video clips here, or browse"
                    hint="MP4, MOV, WebM or MKV. Up to 2 GB and 30 minutes per clip."
                    accept={VIDEO_ACCEPT}
                    multiple
                    onFiles={(files) => add(files, 'video')}
                    icon={<Film className="size-5" aria-hidden />}
                    compact={videos.length > 0}
                  />
                  <ImportList items={videos} onRemove={remove} onRetry={retry} label="Video clips" />
                </div>

                <div className="space-y-3">
                  <h2 className="text-2xs font-semibold uppercase tracking-[0.14em] text-fg">Music</h2>
                  {music.length === 0 ? (
                    <DropZone
                      label="Add a song or background track"
                      hint="MP3, WAV, M4A, AAC, OGG or FLAC. Use music you have the rights to."
                      accept={AUDIO_ACCEPT}
                      onFiles={(files) => add(files, 'audio')}
                      icon={<Music2 className="size-5" aria-hidden />}
                      compact
                    />
                  ) : (
                    <ImportList items={music} onRemove={remove} onRetry={retry} label="Music" />
                  )}
                  {readyMusic && readyMusic.metadata.durationSec < settings.targetDurationSec ? (
                    <p className="flex items-center gap-1.5 text-xs text-warning">
                      <TriangleAlert className="size-3.5" aria-hidden />
                      The music ({formatDuration(readyMusic.metadata.durationSec)}) is shorter than the target length ({formatDuration(settings.targetDurationSec)}).
                    </p>
                  ) : null}
                </div>
              </div>
            ) : step === 1 ? (
              <FormatStep settings={settings} update={update} maxResolution={caps?.maxExportResolution ?? null} />
            ) : (
              <StyleStep settings={settings} update={update} />
            )}
          </div>

          <div className="flex items-center justify-between border-t border-line px-5 py-3">
            <Button variant="ghost" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
              <ArrowLeft /> Back
            </Button>
            {step < STEPS.length - 1 ? (
              <Button variant="secondary" onClick={() => setStep((s) => s + 1)}>
                Next: {STEPS[step + 1]!.label} <ArrowRight />
              </Button>
            ) : null}
          </div>
        </div>

        <aside aria-label="Project summary" className="h-fit space-y-4 rounded-md border border-line bg-panel p-4 shadow-panel lg:sticky lg:top-20">
          <div className="space-y-1.5">
            <Label htmlFor="project-name">Project name</Label>
            <Input
              id="project-name"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={!nameValid}
              onKeyDown={(e) => e.key === 'Enter' && void create()}
            />
          </div>

          <dl className="space-y-2 text-xs">
            {[
              ['Output', `${settings.aspectRatio} · ${width}×${height}`],
              ['Frame rate', `${settings.fps} fps`],
              ['Length', `${settings.targetDurationSec}s`],
              ['Style', STYLE_LABELS[settings.editingStyle].label],
              ['Automation', AUTOMATION_LABELS[settings.automationLevel].label],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-fg-subtle">{k}</dt>
                <dd className="font-mono text-fg">{v}</dd>
              </div>
            ))}
          </dl>

          <div className="flex flex-wrap gap-1.5 border-t border-line pt-3">
            <Badge tone={readyVideos.length ? 'accent' : 'neutral'}>{readyVideos.length} clips</Badge>
            <Badge tone={readyMusic ? 'cyan' : 'neutral'}>{readyMusic ? 'music added' : 'no music'}</Badge>
            {busy ? <Badge tone="warning">processing…</Badge> : null}
          </div>

          {creating ? (
            <div className="space-y-1.5">
              <Progress value={creating.total ? creating.done / creating.total : null} label="Saving media" />
              <p className="text-2xs text-fg-subtle">Copying media into browser storage… {creating.done}/{creating.total}</p>
            </div>
          ) : null}

          {failures ? (
            <div role="alert" className="space-y-2 rounded-sm border border-warning/40 bg-warning/5 p-2.5 text-xs">
              <p className="font-medium text-warning">The project was created, but some files could not be saved:</p>
              <ul className="list-inside list-disc space-y-0.5 text-fg-muted">
                {failures.list.map((f) => <li key={f.name}>{f.name}: {f.message}</li>)}
              </ul>
              <Button size="sm" variant="secondary" asChild>
                <Link href={`/projects/${failures.projectId}`} onClick={() => reset()}>Open project</Link>
              </Button>
            </div>
          ) : (
            <Button variant="primary" size="lg" className="w-full" disabled={!canCreate} onClick={() => void create()}>
              {creating ? 'Creating…' : busy ? 'Waiting for files…' : 'Create project'}
            </Button>
          )}
          {readyVideos.length === 0 && !busy ? (
            <p className="text-2xs leading-relaxed text-fg-subtle">You can create an empty project and add clips later.</p>
          ) : null}
        </aside>
      </div>
    </AppShell>
  );
}
