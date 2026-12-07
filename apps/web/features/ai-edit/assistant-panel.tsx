'use client';

import { useState } from 'react';
import { AudioWaveform, CheckCheck, Clapperboard, Gauge, Loader2, PencilLine, RefreshCcw, ScanSearch, Sparkles, Star, TriangleAlert, Wand2, Zap } from 'lucide-react';
import { EDITING_STYLES, formatDuration, type EditingStyle, type EditPlan, type Project } from '@reelai/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { fieldBase } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { STYLE_LABELS, intensityLabel } from '@/lib/labels';
import type { Readiness } from '@/lib/ai-edit';
import { useAnalysisStore } from '@/stores/analysis-store';
import type { AiCommand } from './use-ai-edit';

interface AssistantPanelProps {
  project: Project;
  plan: EditPlan | null;
  readiness: Readiness | undefined;
  stale: string[];
  range: { from: number; to: number } | null;
  run: (command: AiCommand) => void;
  pending: AiCommand | null | undefined;
  busy: boolean;
  onFindMoments: () => void;
  onClearRejections: () => void;
}

function Action({ icon: Icon, label, hint, command, run, pending, busy, disabled }: {
  icon: typeof Sparkles;
  label: string;
  hint: string;
  command: AiCommand;
  run: (c: AiCommand) => void;
  pending: AiCommand | null | undefined;
  busy: boolean;
  disabled?: boolean;
}) {
  const active = pending?.op === command.op;
  return (
    <Button variant="secondary" size="sm" className="h-auto justify-start py-2 text-left" disabled={busy || disabled} onClick={() => run(command)} title={hint}>
      {active ? <Loader2 className="animate-spin" /> : <Icon />}
      <span className="flex flex-col">
        <span className="text-xs">{label}</span>
        <span className="text-2xs font-normal text-fg-subtle">{hint}</span>
      </span>
    </Button>
  );
}

/** The AI assistant: readiness, generation and every edit-wide command. */
export function AssistantPanel(props: AssistantPanelProps) {
  const { project, plan, readiness, stale, range, run, pending, busy } = props;
  const enqueue = useAnalysisStore((s) => s.enqueue);
  const [style, setStyle] = useState<EditingStyle>(project.settings.editingStyle);
  const shared = { run, pending, busy };

  if (!plan) {
    const ready = readiness?.ready ?? false;
    return (
      <div className="space-y-3">
        <ul className="space-y-1.5 text-xs" aria-label="Before generating">
          <li className="flex items-center justify-between">
            <span className="text-fg-muted">Clips analysed</span>
            <Badge tone={readiness && readiness.videosAnalysed === readiness.videosTotal ? 'success' : 'warning'}>
              {readiness ? `${readiness.videosAnalysed}/${readiness.videosTotal}` : '…'}
            </Badge>
          </li>
          <li className="flex items-center justify-between">
            <span className="text-fg-muted">Music analysed</span>
            <Badge tone={!readiness?.hasMusic ? 'neutral' : readiness.musicAnalysed ? 'success' : 'warning'}>
              {!readiness ? '…' : !readiness.hasMusic ? 'no music' : readiness.musicAnalysed ? 'yes' : 'not yet'}
            </Badge>
          </li>
        </ul>
        {readiness && readiness.pending.length > 0 ? (
          <Button variant="secondary" className="w-full" onClick={() => enqueue(readiness.pending)}>
            <ScanSearch /> Analyse everything ({readiness.pending.length})
          </Button>
        ) : null}
        {readiness && !ready && readiness.pending.length > 0 ? (
          <p className="text-2xs text-fg-subtle">Every clip and the music must be analysed first, so no footage is left out.</p>
        ) : null}
        <Button variant="primary" size="lg" className="w-full" disabled={!ready || busy} onClick={() => run({ op: 'plan' })}>
          {pending?.op === 'plan' ? <Loader2 className="animate-spin" /> : <Sparkles />} Generate reel
        </Button>
        <p className="text-2xs leading-relaxed text-fg-subtle">
          {STYLE_LABELS[project.settings.editingStyle].label} style, {intensityLabel(project.settings.aiIntensity).toLowerCase()} intensity, {project.settings.targetDurationSec}s target.
          {!readiness?.hasMusic ? ' Without music, cuts are timed by the style instead of the beat.' : ''}
        </p>
      </div>
    );
  }

  const accepted = plan.decisions.filter((d) => d.status === 'accepted').length;
  const rejected = project.aiEdit?.excludedSegments.length ?? 0;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1.5 text-center">
        {[
          ['Shots', String(plan.decisions.length)],
          ['Length', formatDuration(plan.durationSec)],
          ['Accepted', `${accepted}/${plan.decisions.length}`],
        ].map(([k, v]) => (
          <div key={k} className="rounded-sm border border-line bg-bg-raised py-1.5">
            <div className="font-mono text-sm text-fg">{v}</div>
            <div className="text-2xs text-fg-subtle">{k}</div>
          </div>
        ))}
      </div>

      {stale.length ? (
        <p role="alert" className="flex gap-1.5 rounded-sm border border-warning/40 bg-warning/5 p-2 text-xs text-warning">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> Out of date: {stale.join(', ')}. Generate again to update it.
        </p>
      ) : null}
      {(project.aiEdit?.manualEdits ?? 0) > 0 ? (
        <p className="flex gap-1.5 rounded-sm border border-cyan/30 bg-cyan/5 p-2 text-xs leading-snug text-fg-muted">
          <PencilLine className="mt-0.5 size-3.5 shrink-0 text-cyan" aria-hidden />
          <span>
            You have edited this reel in the editor. AI changes rebuild the AI video track and the music track. Your other tracks, and the filters and adjustments on shots that stay, are kept. Your current edit is saved as a version first.
          </span>
        </p>
      ) : null}
      {plan.warnings.map((w) => (
        <p key={w} className="flex gap-1.5 text-2xs leading-snug text-warning">
          <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden /> {w}
        </p>
      ))}

      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
        <Action icon={RefreshCcw} label="New variation" hint="Re-plan with fresh choices" command={{ op: 'plan' }} {...shared} />
        <Action icon={CheckCheck} label="Accept all" hint="Lock every shot" command={{ op: 'accept-all' }} {...shared} disabled={accepted === plan.decisions.length} />
        <Action icon={Zap} label="More energetic" hint="Faster cuts, more effects" command={{ op: 'more-energetic' }} {...shared} />
        <Action icon={Clapperboard} label="More cinematic" hint="Longer, steadier shots" command={{ op: 'more-cinematic' }} {...shared} />
        <Action icon={Star} label="Improve quality" hint="Favour sharp, well-exposed shots" command={{ op: 'favour-quality' }} {...shared} />
        <Action icon={AudioWaveform} label="Sync to music" hint="Snap every cut to a beat" command={{ op: 'sync-to-beats' }} {...shared} disabled={!project.musicId} />
      </div>

      <div className="flex gap-1.5">
        <label htmlFor="restyle" className="sr-only">Editing style</label>
        <select id="restyle" className={cn(fieldBase, 'flex-1')} value={style} onChange={(e) => setStyle(e.target.value as EditingStyle)}>
          {EDITING_STYLES.map((s) => <option key={s} value={s}>{STYLE_LABELS[s].label}</option>)}
        </select>
        <Button size="md" variant="secondary" disabled={busy || style === project.settings.editingStyle} onClick={() => run({ op: 'restyle', style })}>
          <Wand2 /> Change style
        </Button>
      </div>

      <Button
        variant={range ? 'primary' : 'outline'}
        className="w-full"
        disabled={busy || !range}
        onClick={() => range && run({ op: 'regenerate-range', from: range.from, to: range.to })}
      >
        <RefreshCcw /> {range ? `Regenerate ${formatDuration(range.from)}–${formatDuration(range.to)}` : 'Regenerate selection (drag on the timeline)'}
      </Button>

      <div className="flex items-center justify-between gap-2">
        <Button size="sm" variant="ghost" onClick={props.onFindMoments}>
          <Gauge /> Find best moments
        </Button>
        {rejected > 0 ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={props.onClearRejections} title="Let rejected footage be picked again">
            Reset {rejected} rejected
          </Button>
        ) : null}
      </div>
    </div>
  );
}
