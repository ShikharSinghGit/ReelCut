'use client';

import { useEffect, useRef, useState } from 'react';
import { ScanSearch } from 'lucide-react';
import { formatDuration, type MediaAsset, type VideoAnalysis, type VideoSegment } from '@reelai/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { useMediaBlob, useVideoAnalysis } from '@/hooks/queries';
import { useObjectUrl } from '@/hooks/use-object-url';
import { isActive, useAnalysisStore } from '@/stores/analysis-store';

export const level = (v: number) => (v < 0.15 ? 'low' : v < 0.4 ? 'medium' : 'high');

/** Duration-weighted average of a segment metric. */
export function weighted(segments: VideoSegment[], key: 'motion' | 'cameraMotion' | 'sharpness' | 'brightness'): number {
  let sum = 0;
  let total = 0;
  for (const s of segments) {
    sum += s[key] * (s.end - s.start);
    total += s.end - s.start;
  }
  return total ? sum / total : 0;
}

/** Compact result shown on each clip tile: progress while running, key numbers when done. */
export function ClipAnalysisSummary({ asset }: { asset: MediaAsset }) {
  const { data: analysis } = useVideoAnalysis(asset.id);
  const job = useAnalysisStore((s) => s.jobs[asset.id]);
  const [open, setOpen] = useState(false);

  if (isActive(job)) {
    return (
      <div className="space-y-1">
        <Progress value={job!.fraction} label={`Analysing ${asset.name}`} />
        <p className="text-2xs text-fg-subtle">{job!.status === 'queued' ? 'Waiting…' : `${job!.stage}…`}</p>
      </div>
    );
  }
  if (job?.status === 'error' && !analysis) return <p className="text-2xs text-danger">{job.error}</p>;
  if (!analysis) return null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-1">
        <Badge tone="accent">{analysis.scenes.length + 1} {analysis.scenes.length === 0 ? 'scene' : 'scenes'}</Badge>
        <Badge tone="cyan">sharp {Math.round(weighted(analysis.segments, 'sharpness') * 100)}%</Badge>
        <Badge>motion {level(weighted(analysis.segments, 'motion'))}</Badge>
        <Button size="sm" variant="ghost" className="ml-auto h-6 px-1.5 text-2xs" onClick={() => setOpen(true)} aria-label={`Analysis details for ${asset.name}`}>
          <ScanSearch className="size-3.5" /> Details
        </Button>
      </div>
      {open ? <ClipAnalysisDialog asset={asset} analysis={analysis} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

const ROWS: { key: 'motion' | 'cameraMotion' | 'sharpness' | 'brightness'; label: string; color: string }[] = [
  { key: 'motion', label: 'Subject motion', color: '139 92 246' },
  { key: 'cameraMotion', label: 'Camera motion', color: '251 191 36' },
  { key: 'sharpness', label: 'Sharpness', color: '34 211 238' },
  { key: 'brightness', label: 'Brightness', color: '232 234 246' },
];

/**
 * Per-segment metrics on a shared timeline under the clip. Clicking a segment
 * plays from its start, so each score can be checked against the footage.
 */
function ClipAnalysisDialog({ asset, analysis, onClose }: { asset: MediaAsset; analysis: VideoAnalysis; onClose: () => void }) {
  const { data: blob } = useMediaBlob(asset.id);
  const url = useObjectUrl(blob);
  const videoRef = useRef<HTMLVideoElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const enqueue = useAnalysisStore((s) => s.enqueue);
  const duration = analysis.durationSec;

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const video = videoRef.current;
      if (video && headRef.current) headRef.current.style.left = `${(video.currentTime / duration) * 100}%`;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [duration]);

  const playFrom = (time: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = time;
    void video.play();
  };

  // By midpoint, so rounding at a cut cannot put a segment in the wrong scene.
  const sceneIndex = (segment: VideoSegment) => analysis.scenes.filter((s) => s.time <= (segment.start + segment.end) / 2).length;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={asset.name}
      description={`${analysis.segments.length} segments, ${analysis.scenes.length} ${analysis.scenes.length === 1 ? 'cut' : 'cuts'}, sampled at ${analysis.sampleRate.toFixed(1)} fps${analysis.decoder === 'element' ? ' in compatibility mode' : ''}. Click a segment to play it.`}
      className="w-[min(94vw,880px)]"
      footer={
        <>
          <Button variant="ghost" onClick={() => { enqueue([{ mediaId: asset.id, kind: 'video', force: true }]); onClose(); }}>Re-analyse</Button>
          <Button variant="secondary" onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex justify-center overflow-hidden rounded-sm bg-black">
          {url ? <video ref={videoRef} src={url} controls muted playsInline className="max-h-[42vh] w-full object-contain" /> : <div className="skeleton h-48 w-full" />}
        </div>

        <div className="grid grid-cols-[110px_1fr] items-center gap-x-3 gap-y-1.5">
          <span className="text-2xs text-fg-subtle">Scenes</span>
          <div className="relative flex h-5 overflow-hidden rounded-xs">
            {analysis.segments.map((seg) => (
              <button
                key={seg.start}
                type="button"
                onClick={() => playFrom(seg.start)}
                title={`Scene ${sceneIndex(seg) + 1}: ${formatDuration(seg.start)}–${formatDuration(seg.end)}`}
                aria-label={`Play from ${formatDuration(seg.start)}, scene ${sceneIndex(seg) + 1}`}
                className="h-full border-r border-bg hover:brightness-125"
                style={{ width: `${((seg.end - seg.start) / duration) * 100}%`, background: sceneIndex(seg) % 2 ? 'var(--color-panel-3)' : 'var(--color-line-strong)' }}
              />
            ))}
            {analysis.scenes.map((s) => (
              <span key={s.time} aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-cyan" style={{ left: `${(s.time / duration) * 100}%` }} />
            ))}
            <div ref={headRef} aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-fg" />
          </div>

          {ROWS.map((row) => (
            <div key={row.key} className="contents">
              <span className="text-2xs text-fg-subtle">{row.label}</span>
              <div className="flex h-4 overflow-hidden rounded-xs bg-bg-raised" aria-hidden>
                {analysis.segments.map((seg) => (
                  <button
                    key={seg.start}
                    type="button"
                    tabIndex={-1}
                    onClick={() => playFrom(seg.start)}
                    title={`${row.label}: ${Math.round(seg[row.key] * 100)}% at ${formatDuration(seg.start)}`}
                    className="h-full border-r border-bg/60"
                    style={{ width: `${((seg.end - seg.start) / duration) * 100}%`, background: `rgb(${row.color} / ${0.08 + seg[row.key] * 0.85})` }}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        <p className="text-2xs leading-relaxed text-fg-subtle">
          Subject motion is movement left after camera movement is cancelled out, so a pan over a still landscape scores low and a runner on a locked-off shot scores high.
          Scores use fixed scales, so clips are comparable with each other.
        </p>
      </div>
    </Dialog>
  );
}
