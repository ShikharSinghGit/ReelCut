'use client';

import { ScanSearch, X } from 'lucide-react';
import type { MediaId } from '@reelai/shared-types';
import { Button } from '@/components/ui/button';
import { isActive, useAnalysisStore } from '@/stores/analysis-store';

/**
 * Queues every clip for analysis. Clips that already have a current result are
 * skipped by the runner, so pressing this again only does new work.
 */
export function AnalyseClipsButton({ videoIds }: { videoIds: MediaId[] }) {
  const jobs = useAnalysisStore((s) => s.jobs);
  const enqueue = useAnalysisStore((s) => s.enqueue);
  const cancel = useAnalysisStore((s) => s.cancel);
  const active = videoIds.filter((id) => isActive(jobs[id]));
  if (videoIds.length === 0) return null;

  if (active.length > 0) {
    const done = videoIds.filter((id) => jobs[id]?.status === 'done').length;
    return (
      <Button size="sm" variant="outline" onClick={() => active.forEach(cancel)} aria-label="Cancel clip analysis">
        <X /> Analysing {Math.min(done + 1, videoIds.length)}/{videoIds.length}
      </Button>
    );
  }
  return (
    <Button size="sm" variant="primary" onClick={() => enqueue(videoIds.map((mediaId) => ({ mediaId, kind: 'video' as const })))}>
      <ScanSearch /> Analyse clips
    </Button>
  );
}
