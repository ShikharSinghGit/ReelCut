'use client';

import { useQuery } from '@tanstack/react-query';
import type { Moment } from '@reelai/ai-engine';
import { formatDuration, type ProjectId } from '@reelai/shared-types';
import { Dialog } from '@/components/ui/dialog';
import { useObjectUrl } from '@/hooks/use-object-url';
import { findMoments } from '@/lib/ai-edit';
import { describeError } from '@/lib/import-pipeline';
import { useFrame } from './use-ai-edit';

function MomentRow({ moment, rank }: { moment: Moment; rank: number }) {
  const { data } = useFrame(moment.mediaId, (moment.start + moment.end) / 2, 200);
  const url = useObjectUrl(data);
  return (
    <li className="flex gap-3 rounded-sm border border-line bg-bg-raised p-2">
      <div className="h-16 w-28 shrink-0 overflow-hidden rounded-xs bg-panel-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- blob: URL */}
        {url ? <img src={url} alt="" className="size-full object-cover" /> : <div className="skeleton size-full" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-mono text-fg-subtle">#{rank}</span>
          <span className="font-mono text-fg">score {Math.round(moment.score * 100)}</span>
          <span className="font-mono text-fg-subtle">{formatDuration(moment.start)}–{formatDuration(moment.end)}</span>
        </div>
        <p className="mt-1 text-xs leading-snug text-fg-muted">{moment.reason}</p>
      </div>
    </li>
  );
}

/** The best stretches of footage for the project's style, regardless of the music. */
export function BestMomentsDialog({ projectId, styleLabel, onClose }: { projectId: ProjectId; styleLabel: string; onClose: () => void }) {
  const { data, error, isLoading } = useQuery({ queryKey: ['moments', projectId, styleLabel], queryFn: () => findMoments(projectId, 8), staleTime: 0 });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Best moments" description={`Top footage for the ${styleLabel} style, at most one per scene.`} className="w-[min(94vw,640px)]">
      {isLoading ? (
        <div className="skeleton h-40 rounded-sm" />
      ) : error ? (
        <p role="alert" className="text-sm text-danger">{describeError(error)}</p>
      ) : (
        <ol className="max-h-[60vh] space-y-1.5 overflow-y-auto" aria-label="Best moments">
          {data!.map((m, i) => <MomentRow key={`${m.mediaId}-${m.start}`} moment={m} rank={i + 1} />)}
        </ol>
      )}
    </Dialog>
  );
}
