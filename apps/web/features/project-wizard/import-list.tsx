'use client';

import { CircleAlert, Music2, RotateCw, TriangleAlert, X } from 'lucide-react';
import { formatBytes, formatDuration, type MediaMetadata } from '@reelai/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useObjectUrl } from '@/hooks/use-object-url';
import type { ImportItem, ImportStatus } from '@/stores/import-store';

const STATUS_TEXT: Record<ImportStatus, string> = {
  queued: 'Waiting',
  checking: 'Checking file',
  probing: 'Reading metadata',
  thumbnail: 'Creating preview',
  ready: 'Ready',
  error: 'Failed',
};

export function describeMetadata(metadata: MediaMetadata): string[] {
  if (metadata.kind === 'video') {
    return [
      `${metadata.width}×${metadata.height}`,
      metadata.fps ? `${metadata.fps} fps` : 'fps unknown',
      formatDuration(metadata.durationSec),
      metadata.codec?.toUpperCase() ?? metadata.container.toUpperCase(),
      metadata.audio ? 'audio' : 'no audio',
    ];
  }
  return [
    formatDuration(metadata.durationSec),
    `${(metadata.sampleRate / 1000).toFixed(1)} kHz`,
    metadata.channels === 1 ? 'mono' : metadata.channels === 2 ? 'stereo' : `${metadata.channels} ch`,
    metadata.codec?.toUpperCase() ?? metadata.container.toUpperCase(),
  ];
}

function Row({ item, onRemove, onRetry }: { item: ImportItem; onRemove: () => void; onRetry: () => void }) {
  const thumbUrl = useObjectUrl(item.result?.thumbnail);
  const busy = item.status !== 'ready' && item.status !== 'error';
  return (
    <li className="flex items-center gap-3 rounded-sm border border-line bg-bg-raised p-2">
      <div className="flex h-11 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xs bg-panel-2">
        {thumbUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- blob: URL
          <img src={thumbUrl} alt="" className="size-full object-cover" />
        ) : item.role === 'audio' ? (
          <Music2 className="size-4 text-cyan" aria-hidden />
        ) : busy ? (
          <Spinner label={`Processing ${item.file.name}`} />
        ) : (
          <CircleAlert className="size-4 text-fg-subtle" aria-hidden />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[13px] text-fg" title={item.file.name}>{item.file.name}</span>
          <span className="shrink-0 font-mono text-2xs text-fg-subtle">{formatBytes(item.file.size)}</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1" aria-live="polite">
          {item.status === 'ready' && item.result ? (
            describeMetadata(item.result.metadata).map((part) => <Badge key={part}>{part}</Badge>)
          ) : item.status === 'error' ? (
            <span className="text-xs text-danger">{item.error}</span>
          ) : (
            <span className="text-xs text-fg-subtle">{STATUS_TEXT[item.status]}…</span>
          )}
        </div>
        {item.result?.warning ? (
          <p className="mt-1 flex items-center gap-1.5 text-2xs text-warning">
            <TriangleAlert className="size-3" aria-hidden /> {item.result.warning}
          </p>
        ) : null}
      </div>
      {item.status === 'error' ? (
        <Button size="icon-sm" variant="ghost" aria-label={`Retry ${item.file.name}`} onClick={onRetry}>
          <RotateCw />
        </Button>
      ) : null}
      <Button size="icon-sm" variant="ghost" aria-label={`${busy ? 'Cancel' : 'Remove'} ${item.file.name}`} onClick={onRemove}>
        <X />
      </Button>
    </li>
  );
}

interface ImportListProps {
  items: ImportItem[];
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
  label: string;
}

export function ImportList({ items, onRemove, onRetry, label }: ImportListProps) {
  if (items.length === 0) return null;
  return (
    <ul aria-label={label} className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
      {items.map((item) => (
        <Row key={item.id} item={item} onRemove={() => onRemove(item.id)} onRetry={() => onRetry(item.id)} />
      ))}
    </ul>
  );
}
