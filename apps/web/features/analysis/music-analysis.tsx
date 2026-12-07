'use client';

import { AudioLines, RotateCw, X } from 'lucide-react';
import { formatDuration, type MediaAsset } from '@reelai/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useAudioAnalysis, useMediaBlob } from '@/hooks/queries';
import { useObjectUrl } from '@/hooks/use-object-url';
import { isActive, useAnalysisStore } from '@/stores/analysis-store';
import { SECTION_STYLES } from './section-styles';
import { WaveformView } from './waveform-view';

export function tempoLabel(confidence: number): { label: string; tone: 'success' | 'warning' | 'neutral' } {
  if (confidence >= 0.6) return { label: 'steady tempo', tone: 'success' };
  if (confidence >= 0.3) return { label: 'variable tempo', tone: 'warning' };
  return { label: 'no clear pulse', tone: 'neutral' };
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-sm border border-line bg-bg-raised px-3 py-2">
      <div className="text-2xs uppercase tracking-[0.1em] text-fg-subtle">{label}</div>
      <div className="mt-0.5 font-mono text-base font-semibold text-fg">{value}</div>
      {sub ? <div className="text-2xs text-fg-subtle">{sub}</div> : null}
    </div>
  );
}

/** Music analysis: tempo, beats, drops, sections, and a waveform player that shows them. */
export function MusicAnalysis({ music }: { music: MediaAsset }) {
  const { data: analysis, isLoading } = useAudioAnalysis(music.id);
  const job = useAnalysisStore((s) => s.jobs[music.id]);
  const enqueue = useAnalysisStore((s) => s.enqueue);
  const cancel = useAnalysisStore((s) => s.cancel);
  const { data: blob } = useMediaBlob(analysis ? music.id : null);
  const audioUrl = useObjectUrl(blob);
  const running = isActive(job);

  if (isLoading) return <div className="skeleton h-40 rounded-sm" />;

  if (running) {
    return (
      <div className="space-y-2 rounded-sm border border-line bg-bg-raised p-3">
        <div className="flex items-center justify-between text-xs">
          <span className="text-fg-muted">{job!.status === 'queued' ? 'Waiting to analyse…' : `${job!.stage}…`}</span>
          <Button size="sm" variant="ghost" onClick={() => cancel(music.id)}>
            <X /> Cancel
          </Button>
        </div>
        <Progress value={job!.fraction} label="Music analysis progress" />
      </div>
    );
  }

  if (!analysis) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-dashed border-line-strong p-3">
        <p className="text-[13px] text-fg-muted">
          {job?.status === 'error' ? <span className="text-danger">{job.error}</span> : 'Find the tempo, beats, bass drops and song sections. The AI uses them to cut on the music.'}
        </p>
        <Button variant="primary" size="sm" onClick={() => enqueue([{ mediaId: music.id, kind: 'audio' }])}>
          <AudioLines /> {job?.status === 'error' ? 'Try again' : 'Analyse music'}
        </Button>
      </div>
    );
  }

  const strong = analysis.beats.filter((b) => b.isStrong).length;
  const drops = analysis.events.filter((e) => e.kind === 'bass-drop');
  const tempo = tempoLabel(analysis.bpmConfidence);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Tempo" value={analysis.bpm ? `${analysis.bpm} BPM` : '—'} sub={tempo.label} />
        <Stat label="Beats" value={String(analysis.beats.length)} sub={`${strong} strong`} />
        <Stat label="Bass drops" value={String(drops.length)} sub={drops.length ? drops.map((d) => formatDuration(d.time)).join(', ') : 'none found'} />
        <Stat label="Sections" value={String(analysis.sections.length)} sub={formatDuration(analysis.durationSec)} />
      </div>

      <WaveformView analysis={analysis} audioUrl={audioUrl} />

      <ul aria-label="Song sections" className="flex flex-wrap gap-1.5">
        {analysis.sections.map((section) => {
          const style = SECTION_STYLES[section.kind];
          return (
            <li key={section.start} title={style.description} className="flex items-center gap-1.5 rounded-xs border border-line bg-bg-raised px-2 py-1 text-2xs">
              <span className="size-2 rounded-full" style={{ background: style.fill }} aria-hidden />
              <span className="text-fg">{style.label}</span>
              <span className="font-mono text-fg-subtle">
                {formatDuration(section.start)}–{formatDuration(section.end)}
              </span>
            </li>
          );
        })}
      </ul>

      <div className="flex items-center justify-between">
        <Badge tone={tempo.tone}>confidence {Math.round(analysis.bpmConfidence * 100)}%</Badge>
        <Button size="sm" variant="ghost" onClick={() => enqueue([{ mediaId: music.id, kind: 'audio', force: true }])}>
          <RotateCw /> Re-analyse
        </Button>
      </div>
    </div>
  );
}
