'use client';

import { useEffect, useRef } from 'react';
import { DropdownMenu } from 'radix-ui';
import { Check, ChevronDown, Play, Replace, X } from 'lucide-react';
import { formatPrecise, type EditDecision, type EditPlan, type MediaAsset, type MediaClip } from '@reelai/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useObjectUrl } from '@/hooks/use-object-url';
import { cn } from '@/lib/cn';
import type { PlaybackClock } from '@/lib/playback-clock';
import { effectName, transitionName } from './labels';
import type { AiCommand } from './use-ai-edit';
import { useFrame } from './use-ai-edit';

interface DecisionListProps {
  plan: EditPlan;
  media: Map<string, MediaAsset>;
  clock: PlaybackClock;
  selectedId: string | null;
  onSelect: (id: string) => void;
  run: (command: AiCommand) => void;
  busy: boolean;
}

function Thumb({ decision }: { decision: EditDecision }) {
  const { data } = useFrame(decision.mediaId, (decision.sourceStart + decision.sourceEnd) / 2, 160);
  const url = useObjectUrl(data);
  return (
    <div className="h-14 w-24 shrink-0 overflow-hidden rounded-xs bg-panel-3">
      {/* eslint-disable-next-line @next/next/no-img-element -- blob: URL */}
      {url ? <img src={url} alt="" className="size-full object-cover" /> : <div className="skeleton size-full" />}
    </div>
  );
}

function Row({ decision, index, clip, asset, selected, props }: { decision: EditDecision; index: number; clip: MediaClip | undefined; asset: MediaAsset | undefined; selected: boolean; props: DecisionListProps }) {
  const ref = useRef<HTMLLIElement>(null);
  const { run, busy, clock, onSelect } = props;
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);

  return (
    <li
      ref={ref}
      aria-current={selected ? 'true' : undefined}
      className={cn('flex gap-3 rounded-sm border p-2 transition-colors', selected ? 'border-accent bg-accent/8' : 'border-line bg-bg-raised')}
    >
      <Thumb decision={decision} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-2xs text-fg-subtle">#{index + 1}</span>
          <span className="font-mono text-xs text-fg">{formatPrecise(decision.start)}–{formatPrecise(decision.end)}</span>
          <span className="truncate text-2xs text-fg-subtle">{asset?.name ?? 'missing clip'}</span>
          {decision.status === 'accepted' ? <Badge tone="success">accepted</Badge> : null}
          {decision.speed !== 1 ? <Badge tone="cyan">{Math.round(decision.speed * 100)}% speed</Badge> : null}
          {clip?.transitionIn ? <Badge tone="cyan">{transitionName(clip.transitionIn.transitionId)}</Badge> : null}
          {clip?.effects.map((e) => <Badge key={e.id} tone="warning">{effectName(e.effectId)}</Badge>)}
        </div>
        <p className="line-clamp-2 text-xs leading-snug text-fg-muted">{decision.reason}</p>
        <div className="flex items-center gap-2">
          <div className="h-1 w-20 overflow-hidden rounded-full bg-panel-3" aria-hidden>
            <div className="h-full bg-gradient-to-r from-accent-strong to-cyan" style={{ width: `${Math.round(decision.score * 100)}%` }} />
          </div>
          <span className="font-mono text-2xs text-fg-subtle">score {Math.round(decision.score * 100)}</span>
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-end justify-between gap-1">
        <Button size="icon-sm" variant="ghost" aria-label={`Play shot ${index + 1}`} onClick={() => { onSelect(decision.id); clock.seek(decision.start); }}>
          <Play />
        </Button>
        <div className="flex gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Accept shot ${index + 1}`}
            disabled={busy || decision.status === 'accepted'}
            onClick={() => run({ op: 'accept', id: decision.id })}
          >
            <Check />
          </Button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={`Replace shot ${index + 1}`} disabled={busy || decision.alternatives.length === 0}>
                <Replace />
                <ChevronDown className="!size-3" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={4} className="glass z-50 w-80 rounded-md border border-line-strong p-1 shadow-panel">
                <DropdownMenu.Label className="px-2 py-1 text-2xs uppercase tracking-wider text-fg-subtle">Replace with</DropdownMenu.Label>
                {decision.alternatives.map((alt, i) => (
                  <DropdownMenu.Item
                    key={`${alt.mediaId}-${alt.sourceStart}`}
                    onSelect={() => run({ op: 'replace', id: decision.id, alternative: i })}
                    className="cursor-pointer rounded-xs px-2 py-1.5 text-xs text-fg outline-none data-[highlighted]:bg-accent/15"
                  >
                    <span className="block">{alt.reason}</span>
                    <span className="font-mono text-2xs text-fg-subtle">score {Math.round(alt.score * 100)}</span>
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <Button size="icon-sm" variant="ghost" aria-label={`Reject shot ${index + 1}`} disabled={busy} onClick={() => run({ op: 'reject', id: decision.id })}>
            <X />
          </Button>
        </div>
      </div>
    </li>
  );
}

/** Every AI decision with its reason, score, effects and review actions. */
export function DecisionList(props: DecisionListProps) {
  const { plan, media, selectedId } = props;
  const clips = new Map(
    (plan.timeline.tracks.find((t) => t.kind === 'video')?.clips ?? []).filter((c): c is MediaClip => c.kind === 'media').map((c) => [c.aiDecisionId, c]),
  );
  const sorted = [...plan.decisions].sort((a, b) => a.start - b.start);
  return (
    <ol aria-label="AI decisions" className="max-h-[560px] space-y-1.5 overflow-y-auto pr-1">
      {sorted.map((d, i) => (
        <Row key={d.id} decision={d} index={i} clip={clips.get(d.id)} asset={media.get(d.mediaId)} selected={d.id === selectedId} props={props} />
      ))}
    </ol>
  );
}
