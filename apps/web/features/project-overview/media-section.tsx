'use client';

import { Film, Music2, TriangleAlert, X } from 'lucide-react';
import { formatBytes, type MediaAsset } from '@reelai/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AUDIO_ACCEPT, FileButton, VIDEO_ACCEPT } from '@/components/ui/file-button';
import { useThumbnail } from '@/hooks/queries';
import { useObjectUrl } from '@/hooks/use-object-url';
import { describeMetadata } from '@/features/project-wizard/import-list';
import { ClipAnalysisSummary } from '@/features/analysis/clip-analysis';

interface MediaTileProps {
  asset: MediaAsset;
  missing: boolean;
  onRemove: () => void;
  onRelink: (file: File) => void;
}

export function MediaTile({ asset, missing, onRemove, onRelink }: MediaTileProps) {
  const { data: thumb } = useThumbnail(asset.thumbnailKey);
  const url = useObjectUrl(thumb);
  const isAudio = asset.kind === 'audio';
  return (
    <li className="group relative overflow-hidden rounded-sm border border-line bg-bg-raised">
      <div className={`relative flex items-center justify-center bg-panel-2 ${isAudio ? 'h-16' : 'aspect-video'}`}>
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- blob: URL
          <img src={url} alt="" className={`size-full object-cover ${missing ? 'opacity-30 grayscale' : ''}`} />
        ) : isAudio ? (
          <Music2 className="size-5 text-cyan" aria-hidden />
        ) : (
          <Film className="size-5 text-fg-subtle" aria-hidden />
        )}
        {missing ? (
          <span className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-black/70 px-2 py-1 text-2xs text-warning">
            <TriangleAlert className="size-3" aria-hidden /> File missing from storage
          </span>
        ) : null}
        <Button
          size="icon-sm"
          variant="secondary"
          className="absolute right-1.5 top-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          aria-label={`Remove ${asset.name} from project`}
          onClick={onRemove}
        >
          <X />
        </Button>
      </div>
      <div className="space-y-1.5 p-2">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-xs text-fg" title={asset.name}>{asset.name}</span>
          <span className="shrink-0 font-mono text-2xs text-fg-subtle">{formatBytes(asset.sizeBytes)}</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {describeMetadata(asset.metadata).slice(0, 4).map((part) => <Badge key={part}>{part}</Badge>)}
        </div>
        {!missing && !isAudio ? <ClipAnalysisSummary asset={asset} /> : null}
        {missing ? (
          <FileButton
            size="sm"
            variant="outline"
            className="w-full"
            accept={isAudio ? AUDIO_ACCEPT : VIDEO_ACCEPT}
            onFiles={([file]) => file && onRelink(file)}
            aria-label={`Re-link ${asset.name} to the original file`}
          >
            Re-link original file
          </FileButton>
        ) : null}
      </div>
    </li>
  );
}
