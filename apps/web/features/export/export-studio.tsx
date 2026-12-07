'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, CircleX, Download, Loader2, RotateCcw, SquarePen, TriangleAlert, Upload } from 'lucide-react';
import {
  buildSettings,
  defaultResolution,
  detectEncoderSupport,
  estimateSize,
  exportChoices,
  hasAudibleClips,
  QUALITY_LABELS,
  type FormatChoice,
} from '@reelai/export-engine';
import {
  EXPORT_QUALITIES,
  FRAME_RATES,
  formatBytes,
  formatDuration,
  outputDimensions,
  toAppError,
  type ExportEngine,
  type ExportQuality,
  type ExportSettings,
  type FrameRate,
  type MediaAsset,
  type Project,
  type ProjectId,
  type ResolutionPreset,
} from '@reelai/shared-types';
import { timelineDuration } from '@reelai/timeline-engine';
import { AppShell } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Section } from '@/components/ui/section';
import { Segmented } from '@/components/ui/segmented';
import { PreviewCanvas, PreviewTransport } from '@/features/editor/preview-canvas';
import { queryKeys, useCapabilities, useMediaCheck, useProject, useProjectMedia, useThumbnail } from '@/hooks/queries';
import { useObjectUrl } from '@/hooks/use-object-url';
import { downloadBlob, safeFilename } from '@/lib/download';
import type { TimelinePlayer } from '@/lib/editor/player';
import { clearExportTemp, runExport, type ExportOutcome, type ExportProgressState } from '@/lib/export/run-export';
import { describeError } from '@/lib/import-pipeline';
import { PlaybackClock } from '@/lib/playback-clock';

type Job =
  | { state: 'idle' }
  | { state: 'running'; settings: ExportSettings; progress: ExportProgressState; startedAt: number }
  | { state: 'done'; outcome: ExportOutcome }
  | { state: 'failed'; settings: ExportSettings; message: string; cancelled: boolean };

const ENGINE_LABELS: Record<ExportEngine, { label: string; hint: string }> = {
  webcodecs: { label: 'Fast (WebCodecs)', hint: "Uses this device's video encoder, usually hardware" },
  ffmpeg: { label: 'Compatibility (FFmpeg.wasm)', hint: 'Software encoder. Slow, up to 1080p, works without WebCodecs' },
};

const PHASE_LABELS: Record<ExportProgressState['phase'], string> = {
  preparing: 'Preparing',
  audio: 'Mixing audio',
  video: 'Rendering frames',
  finalizing: 'Finishing the file',
  verifying: 'Checking the file',
  saving: 'Saving',
};

function Preview({ project, media }: { project: Project; media: readonly MediaAsset[] }) {
  const [clock] = useState(() => new PlaybackClock());
  const [player, setPlayer] = useState<TimelinePlayer | null>(null);
  const [playing, setPlaying] = useState(false);
  return (
    <div className="space-y-2">
      <div className="rounded-sm bg-black/60 p-2">
        <PreviewCanvas className="h-[min(56vh,520px)] w-full" timeline={project.timeline} media={media} settings={project.settings} clock={clock} onPlayer={setPlayer} onPlaying={setPlaying} />
      </div>
      <PreviewTransport player={player} clock={clock} playing={playing} duration={timelineDuration(project.timeline)} fps={project.settings.fps} />
      <CoverDownload project={project} />
    </div>
  );
}

/** The custom cover made in the editor, to upload alongside the video. */
function CoverDownload({ project }: { project: Project }) {
  const key = project.cover?.thumbnailKey ?? null;
  const { data: blob } = useThumbnail(key);
  const url = useObjectUrl(blob);
  if (!key) return <p className="text-2xs text-fg-subtle">Tip: make a cover (thumbnail) with a title from the editor’s Cover button.</p>;
  return (
    <div className="flex items-center gap-3 rounded-sm border border-line bg-bg-raised p-2">
      {/* eslint-disable-next-line @next/next/no-img-element -- blob: URL */}
      {url ? <img src={url} alt="Cover" className="h-16 rounded-xs object-cover" /> : <div className="skeleton h-16 w-10 rounded-xs" />}
      <div className="min-w-0 flex-1 text-2xs text-fg-muted">
        <p className="font-medium text-fg">Cover</p>
        <p>{project.cover?.title ? `“${project.cover.title}”` : 'No title'}</p>
      </div>
      <Button size="sm" variant="secondary" disabled={!blob} onClick={() => blob && downloadBlob(blob, safeFilename(`${project.name} cover`, 'jpg'))}>
        <Download /> Cover JPG
      </Button>
    </div>
  );
}

function ProgressPanel({ job, onCancel }: { job: Extract<Job, { state: 'running' }>; onCancel: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const { progress, startedAt, settings } = job;
  const elapsed = (now - startedAt) / 1000;
  const rendered = progress.framesTotal ? progress.framesDone / settings.fps : 0;
  const speed = elapsed > 1 && rendered > 0 ? rendered / elapsed : null;
  const remaining = progress.fraction > 0.05 ? (elapsed / progress.fraction) * (1 - progress.fraction) : null;
  return (
    <div className="space-y-3" aria-live="polite">
      <div className="flex items-center justify-between text-xs">
        <span className="flex items-center gap-2 font-medium text-fg">
          <Loader2 className="size-3.5 animate-spin text-accent-soft" aria-hidden /> {PHASE_LABELS[progress.phase]}
        </span>
        <span className="font-mono text-fg-muted" data-testid="export-percent">{Math.round(progress.fraction * 100)}%</span>
      </div>
      <Progress value={progress.fraction} label="Export progress" />
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-2xs">
        <dt className="text-fg-subtle">Frames</dt>
        <dd className="text-right font-mono text-fg">{progress.framesTotal ? `${progress.framesDone} / ${progress.framesTotal}` : '…'}</dd>
        <dt className="text-fg-subtle">Elapsed</dt>
        <dd className="text-right font-mono text-fg">{formatDuration(elapsed)}</dd>
        <dt className="text-fg-subtle">Speed</dt>
        <dd className="text-right font-mono text-fg">{speed ? `${speed.toFixed(2)}× real time` : '…'}</dd>
        <dt className="text-fg-subtle">Time left</dt>
        <dd className="text-right font-mono text-fg">{remaining !== null ? `about ${formatDuration(remaining)}` : '…'}</dd>
      </dl>
      <p className="text-2xs text-fg-subtle">Keep this tab open until the export finishes. {settings.engine === 'ffmpeg' ? 'The compatibility engine draws frames on this page, so keep it visible too.' : ''}</p>
      <Button variant="outline" className="w-full" onClick={onCancel}>Cancel export</Button>
    </div>
  );
}

function ResultPanel({ outcome, onAgain }: { outcome: ExportOutcome; onAgain: () => void }) {
  const url = useObjectUrl(outcome.file);
  const { record } = outcome;
  const v = record.verification;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        {v?.ok ? <CircleCheck className="size-5 text-success" aria-hidden /> : <TriangleAlert className="size-5 text-warning" aria-hidden />}
        <p className="text-sm font-medium text-fg" data-testid="export-result">{v?.ok ? 'Export ready and verified' : 'Export finished, but some checks failed'}</p>
      </div>
      {url ? <video src={url} controls playsInline className="max-h-80 w-full rounded-sm bg-black" aria-label="Exported video" data-testid="export-video" /> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => downloadBlob(outcome.file, record.fileName)}>
          <Download /> Download {record.fileName.split('.').pop()?.toUpperCase()} · {formatBytes(record.sizeBytes)}
        </Button>
        <Button variant="secondary" onClick={onAgain}><RotateCcw /> Export again</Button>
      </div>
      {outcome.storageWarning ? <p role="alert" className="text-xs text-warning">{outcome.storageWarning}</p> : null}
      {outcome.warnings.map((w) => <p key={w} className="flex gap-1.5 text-xs text-warning"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {w}</p>)}
      {v ? (
        <ul className="space-y-1 rounded-sm border border-line bg-bg-raised p-3 text-xs" aria-label="Verification">
          {v.checks.map((c) => (
            <li key={c.label} className="flex items-start gap-2">
              {c.ok ? <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-success" aria-label="passed" /> : <CircleX className="mt-0.5 size-3.5 shrink-0 text-danger" aria-label="failed" />}
              <span className="w-32 shrink-0 text-fg-muted">{c.label}</span>
              <span className="font-mono text-fg">{c.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-2xs text-fg-subtle">
        Rendered in {formatDuration(record.renderSec)} with {ENGINE_LABELS[record.settings.engine].label}. {record.blobKey ? 'A copy is kept in this browser under Recent exports on Studio Home.' : 'No copy was kept in this browser.'}
      </p>
    </div>
  );
}

function SettingsForm({ project, media, onStart }: { project: Project; media: readonly MediaAsset[]; onStart: (s: ExportSettings, keep: boolean) => void }) {
  const { data: caps } = useCapabilities();
  const { data: support, error } = useQuery({
    queryKey: ['encoder-support', project.settings.aspectRatio, caps?.deviceMemoryGb ?? null],
    queryFn: () => detectEncoderSupport(project.settings.aspectRatio, caps?.deviceMemoryGb ?? null),
    enabled: !!caps,
    staleTime: Infinity,
  });
  const byId = useMemo(() => new Map(media.map((m) => [m.id as string, m])), [media]);
  const needsAudio = hasAudibleClips(project.timeline, (id) => {
    const m = byId.get(id);
    return !!m && (m.kind === 'audio' || m.metadata.kind === 'video' && m.metadata.audio !== null);
  });
  const choices = useMemo(() => (support ? exportChoices(support, needsAudio) : []), [support, needsAudio]);
  const [formatId, setFormatId] = useState<FormatChoice['id'] | null>(null);
  const [engineId, setEngineId] = useState<ExportEngine | null>(null);
  const [resolution, setResolution] = useState<ResolutionPreset | null>(null);
  const [fps, setFps] = useState<FrameRate>(project.settings.fps);
  const [quality, setQuality] = useState<ExportQuality>('standard');
  const [keep, setKeep] = useState(true);

  if (error) return <p role="alert" className="text-xs text-danger">{describeError(error)}</p>;
  if (!support) return <div className="space-y-2" aria-busy="true"><div className="skeleton h-16 rounded-sm" /><div className="skeleton h-16 rounded-sm" /><p className="text-2xs text-fg-subtle">Checking which encoders this browser has…</p></div>;
  if (choices.length === 0) {
    return <p role="alert" className="text-xs text-danger">This browser has no video encoder ReelAI Studio can use, and WebAssembly is unavailable. Try a current version of Chrome, Edge, Firefox or Safari.</p>;
  }
  const format = choices.find((c) => c.id === formatId) ?? choices[0]!;
  const engine = format.engines.find((e) => e.engine === engineId) ?? format.engines[0]!;
  const res = resolution && engine.resolutions.includes(resolution) ? resolution : defaultResolution(engine, project.settings.resolution);
  const settings = buildSettings({ format, engine, resolution: res, fps, quality, aspect: project.settings.aspectRatio });
  const duration = timelineDuration(project.timeline);
  const dims = outputDimensions(project.settings.aspectRatio, res);
  const hidden = 4 - engine.resolutions.length;

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        onStart(settings, keep);
      }}
    >
      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Format</legend>
        <Segmented label="Format" value={format.id} onChange={(v) => setFormatId(v)} options={choices.map((c) => ({ value: c.id, label: c.label, hint: c.hint }))} className="grid-cols-1 sm:grid-cols-2" />
      </fieldset>
      {format.engines.length > 1 ? (
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Encoder</legend>
          <Segmented label="Encoder" value={engine.engine} onChange={(v) => setEngineId(v)} options={format.engines.map((e) => ({ value: e.engine, label: ENGINE_LABELS[e.engine].label, hint: ENGINE_LABELS[e.engine].hint }))} className="grid-cols-1 sm:grid-cols-2" />
        </fieldset>
      ) : (
        <p className="text-2xs text-fg-subtle">Encoder: {ENGINE_LABELS[engine.engine].label}. {ENGINE_LABELS[engine.engine].hint}.</p>
      )}
      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Resolution</legend>
        <Segmented
          label="Resolution"
          value={res}
          onChange={(v) => setResolution(v)}
          options={engine.resolutions.map((r) => {
            const d = outputDimensions(project.settings.aspectRatio, r);
            return { value: r, label: r, hint: `${d.width}×${d.height}` };
          })}
          className="grid-cols-2 sm:grid-cols-4"
        />
        {hidden > 0 ? <p className="text-2xs text-fg-subtle">{hidden === 1 ? 'One higher resolution is' : `${hidden} resolutions are`} hidden because this encoder cannot produce {hidden === 1 ? 'it' : 'them'} on this device.</p> : null}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Frame rate</legend>
        <Segmented label="Frame rate" value={String(fps)} onChange={(v) => setFps(Number(v) as FrameRate)} options={FRAME_RATES.map((f) => ({ value: String(f), label: `${f} fps`, hint: f === project.settings.fps ? 'Project' : undefined }))} className="grid-cols-3 sm:grid-cols-5" />
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-2xs font-semibold uppercase tracking-[0.12em] text-fg-muted">Quality</legend>
        <Segmented label="Quality" value={quality} onChange={(v) => setQuality(v)} options={EXPORT_QUALITIES.map((q) => ({ value: q, label: QUALITY_LABELS[q].label, hint: QUALITY_LABELS[q].hint }))} className="grid-cols-2" />
      </fieldset>
      <label className="flex items-center gap-2 text-xs text-fg-muted">
        <input type="checkbox" className="accent-accent" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
        Keep a copy in this browser so it can be downloaded again later
      </label>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-sm border border-line bg-bg-raised p-3 text-xs" aria-label="Export summary">
        <dt className="text-fg-subtle">Output</dt>
        <dd className="text-right font-mono text-fg">{dims.width}×{dims.height} · {fps} fps</dd>
        <dt className="text-fg-subtle">Codecs</dt>
        <dd className="text-right font-mono text-fg">{settings.videoCodec.toUpperCase()}{needsAudio ? ` + ${settings.audioCodec.toUpperCase()}` : ', no audio'}</dd>
        <dt className="text-fg-subtle">Bitrate</dt>
        <dd className="text-right font-mono text-fg">{(settings.videoBitrate / 1e6).toFixed(1)} Mbps</dd>
        <dt className="text-fg-subtle">Length</dt>
        <dd className="text-right font-mono text-fg">{formatDuration(duration)}</dd>
        <dt className="text-fg-subtle">Estimated size</dt>
        <dd className="text-right font-mono text-fg">about {formatBytes(estimateSize(settings, duration, needsAudio))}</dd>
      </dl>
      {settings.container === 'mp4' && settings.audioCodec === 'opus' && needsAudio ? <p className="text-2xs text-warning">This browser cannot encode AAC, so the audio is Opus. Current browsers play it; some apps may not.</p> : null}
      <Button type="submit" variant="primary" size="lg" className="w-full"><Upload /> Export video</Button>
    </form>
  );
}

/** Export Studio: settings this browser can produce, the render with progress, and the verified result. */
export function ExportStudio({ projectId }: { projectId: ProjectId }) {
  const qc = useQueryClient();
  const { data: project, error } = useProject(projectId);
  const { data: media = [] } = useProjectMedia(projectId);
  const { data: check } = useMediaCheck(projectId);
  const [job, setJob] = useState<Job>({ state: 'idle' });
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (project) document.title = `Export ${project.name} · ReelAI Studio`;
  }, [project]);
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (abort.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      abort.current?.abort();
      void clearExportTemp();
    };
  }, []);

  const start = async (settings: ExportSettings, keep: boolean) => {
    if (!project) return;
    const controller = new AbortController();
    abort.current = controller;
    const startedAt = Date.now();
    setJob({ state: 'running', settings, progress: { phase: 'preparing', fraction: 0, framesDone: 0, framesTotal: 0 }, startedAt });
    try {
      const outcome = await runExport({
        project,
        media,
        settings,
        keepCopy: keep,
        signal: controller.signal,
        onProgress: (progress) => setJob((j) => (j.state === 'running' ? { ...j, progress } : j)),
      });
      setJob({ state: 'done', outcome });
      void qc.invalidateQueries({ queryKey: queryKeys.exports });
      void qc.invalidateQueries({ queryKey: queryKeys.storage });
    } catch (err) {
      const e = toAppError(err);
      setJob({ state: 'failed', settings, message: e.message, cancelled: e.code === 'cancelled' });
    } finally {
      abort.current = null;
    }
  };

  if (error) {
    return (
      <AppShell title="Project unavailable">
        <p role="alert" className="mx-auto mt-16 max-w-md text-center text-sm text-fg">{describeError(error)}</p>
      </AppShell>
    );
  }
  if (!project) {
    return (
      <AppShell title="Loading…">
        <div className="mx-auto grid max-w-[1200px] gap-5 lg:grid-cols-[minmax(0,1fr)_420px]"><div className="skeleton h-96 rounded-md" /><div className="skeleton h-96 rounded-md" /></div>
      </AppShell>
    );
  }

  const duration = timelineDuration(project.timeline);
  const missing = check?.missing ?? [];
  const blocked = duration <= 0 ? 'The timeline is empty. Add clips in the editor first.' : missing.length ? `${missing.length} media ${missing.length === 1 ? 'file is' : 'files are'} missing from browser storage. Re-link ${missing.length === 1 ? 'it' : 'them'} on the project page first.` : null;

  return (
    <AppShell
      eyebrow={project.name}
      title="Export"
      actions={
        <>
          <Button variant="ghost" asChild><Link href={`/projects/${project.id}`}>Project</Link></Button>
          <Button variant="secondary" asChild><Link href={`/projects/${project.id}/edit`}><SquarePen /> Editor</Link></Button>
        </>
      }
    >
      <div className="mx-auto grid max-w-[1200px] gap-5 lg:grid-cols-[minmax(0,1fr)_440px]">
        <Section title="Preview" meta={<Badge>{formatDuration(duration)}</Badge>}>
          {duration > 0 ? <Preview project={project} media={media} /> : <p className="text-xs text-fg-muted">Nothing to preview yet.</p>}
        </Section>
        <Section title={job.state === 'done' ? 'Result' : job.state === 'running' ? 'Exporting' : 'Settings'}>
          {blocked ? (
            <p role="alert" className="flex gap-2 text-xs text-warning"><TriangleAlert className="size-4 shrink-0" aria-hidden /> {blocked}</p>
          ) : job.state === 'running' ? (
            <ProgressPanel job={job} onCancel={() => abort.current?.abort()} />
          ) : job.state === 'done' ? (
            <ResultPanel outcome={job.outcome} onAgain={() => setJob({ state: 'idle' })} />
          ) : (
            <div className="space-y-4">
              {job.state === 'failed' ? (
                <div role="alert" className={job.cancelled ? 'rounded-sm border border-line bg-bg-raised p-3 text-xs text-fg-muted' : 'space-y-2 rounded-sm border border-danger/40 bg-danger/5 p-3 text-xs'}>
                  <p className={job.cancelled ? '' : 'text-danger'}>{job.cancelled ? 'Export cancelled.' : `Export failed: ${job.message}`}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => void start(job.settings, true)}><RotateCcw /> Retry</Button>
                    {!job.cancelled && job.settings.engine === 'webcodecs' && job.settings.videoCodec === 'h264' ? (
                      <Button size="sm" variant="ghost" onClick={() => void start({ ...job.settings, engine: 'ffmpeg', audioCodec: 'aac', resolution: job.settings.resolution === '1440p' || job.settings.resolution === '2160p' ? '1080p' : job.settings.resolution }, true)}>
                        Try the compatibility engine
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <SettingsForm project={project} media={media} onStart={(s, k) => void start(s, k)} />
            </div>
          )}
        </Section>
      </div>
    </AppShell>
  );
}
