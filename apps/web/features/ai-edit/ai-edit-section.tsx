'use client';

import { useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { MediaAsset, Project } from '@reelai/shared-types';
import { Section } from '@/components/ui/section';
import { useAudioAnalysis } from '@/hooks/queries';
import { currentPlan, staleReasons } from '@/lib/ai-edit';
import { STYLE_LABELS } from '@/lib/labels';
import { PlaybackClock } from '@/lib/playback-clock';
import { AssistantPanel } from './assistant-panel';
import { BestMomentsDialog } from './best-moments-dialog';
import { DecisionList } from './decision-list';
import { EditPreview } from './edit-preview';
import { EditTimeline } from './edit-timeline';
import { useAiEditActions, useReadiness } from './use-ai-edit';

/**
 * The AI edit workspace on the project page: assistant commands, a preview
 * of the generated reel, an overview timeline, and every decision with its
 * reasons for review.
 */
export function AiEditSection({ project, media }: { project: Project; media: MediaAsset[] }) {
  const [clock] = useState(() => new PlaybackClock());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [range, setRange] = useState<{ from: number; to: number } | null>(null);
  const [moments, setMoments] = useState(false);
  const { data: readiness } = useReadiness(project);
  const { data: music } = useAudioAnalysis(project.musicId);
  const actions = useAiEditActions(project.id);
  const plan = useMemo(() => currentPlan(project), [project]);
  const stale = useMemo(() => staleReasons(project), [project]);
  const mediaById = useMemo(() => new Map(media.map((m) => [m.id as string, m])), [media]);

  const run: typeof actions.run = (command) => {
    if (command.op === 'regenerate-range' || command.op === 'plan') setRange(null);
    actions.run(command);
  };

  return (
    <Section
      id="ai-edit"
      title="AI edit"
      meta={<Sparkles className="size-3.5 text-accent-soft" aria-hidden />}
    >
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-4">
          {plan ? (
            <>
              <EditPreview project={project} media={media} clock={clock} />
              <EditTimeline plan={plan} music={music ?? null} clock={clock} selectedId={selectedId} onSelect={setSelectedId} range={range} onRange={setRange} />
            </>
          ) : (
            <div className="flex min-h-56 flex-col items-center justify-center gap-2 rounded-sm border border-dashed border-line-strong p-6 text-center">
              <Sparkles className="size-7 text-accent-soft" aria-hidden />
              <p className="max-w-sm text-[13px] text-fg-muted">
                The AI picks the best moments for the {STYLE_LABELS[project.settings.editingStyle].label.toLowerCase()} style, cuts them on the beat, saves the strongest shot for the drop, and explains every choice.
              </p>
            </div>
          )}
        </div>
        <aside aria-label="AI assistant">
          <AssistantPanel
            project={project}
            plan={plan}
            readiness={readiness}
            stale={stale}
            range={range}
            run={run}
            pending={actions.pending}
            busy={actions.busy}
            onFindMoments={() => setMoments(true)}
            onClearRejections={() => actions.clearRejections()}
          />
        </aside>
      </div>

      {plan ? (
        <div className="mt-4 space-y-2">
          <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-fg">Review shots</h3>
          <DecisionList plan={plan} media={mediaById} clock={clock} selectedId={selectedId} onSelect={setSelectedId} run={run} busy={actions.busy} />
        </div>
      ) : null}
      {moments ? <BestMomentsDialog projectId={project.id} styleLabel={STYLE_LABELS[project.settings.editingStyle].label} onClose={() => setMoments(false)} /> : null}
    </Section>
  );
}
