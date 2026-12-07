'use client';

import Link from 'next/link';
import { Clapperboard, Download, Music2, Trash2 } from 'lucide-react';
import { aspectRatioValue, type ProjectSummary } from '@reelai/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useThumbnail } from '@/hooks/queries';
import { useObjectUrl } from '@/hooks/use-object-url';
import { STYLE_LABELS } from '@/lib/labels';
import { relativeTime } from '@/lib/time';

interface ProjectCardProps {
  project: ProjectSummary;
  onDelete: (project: ProjectSummary) => void;
  onExport: (project: ProjectSummary) => void;
}

/** The project's custom cover if it has one, else the first clip's poster frame. `mediaId` is any thumbnail key. */
export function ProjectThumb({ mediaId, aspect, className }: { mediaId: string | null; aspect: number; className?: string }) {
  const { data: blob, isLoading } = useThumbnail(mediaId);
  const url = useObjectUrl(blob);
  return (
    <div className={`relative flex items-center justify-center overflow-hidden bg-bg-raised ${className ?? ''}`}>
      {/* The frame shows the project's aspect ratio inside a fixed card shape. */}
      <div
        className="relative h-full max-w-full overflow-hidden rounded-xs border border-line-strong/60 bg-panel-2"
        style={{ aspectRatio: String(aspect) }}
      >
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- blob: URLs cannot go through next/image
          <img src={url} alt="" className="size-full object-cover" draggable={false} />
        ) : isLoading && mediaId ? (
          <div className="skeleton size-full" />
        ) : (
          <div className="flex size-full items-center justify-center text-fg-subtle">
            <Clapperboard className="size-6" aria-hidden />
          </div>
        )}
      </div>
    </div>
  );
}

export function ProjectCard({ project, onDelete, onExport }: ProjectCardProps) {
  const { settings } = project;
  return (
    <article className="group relative flex flex-col overflow-hidden rounded-md border border-line bg-panel transition-[border-color,box-shadow] hover:border-accent/50 hover:shadow-glow focus-within:border-accent/60">
      <ProjectThumb mediaId={project.coverThumbnailKey ?? project.coverMediaId} aspect={aspectRatioValue(settings.aspectRatio)} className="h-36 p-2" />
      <div className="flex flex-1 flex-col gap-2 border-t border-line p-3">
        <h3 className="truncate text-[13px] font-semibold text-fg">
          <Link href={`/projects/${project.id}`} className="after:absolute after:inset-0 focus-visible:outline-none">
            {project.name}
          </Link>
        </h3>
        <div className="flex flex-wrap items-center gap-1">
          <Badge tone="accent">{settings.aspectRatio}</Badge>
          <Badge>{settings.resolution}</Badge>
          <Badge>{settings.fps} fps</Badge>
          <Badge tone="cyan">{STYLE_LABELS[settings.editingStyle].label}</Badge>
        </div>
        <div className="mt-auto flex items-center justify-between text-2xs text-fg-subtle">
          <span className="flex items-center gap-2">
            <span>{project.videoCount} {project.videoCount === 1 ? 'clip' : 'clips'}</span>
            {project.hasMusic ? <Music2 className="size-3 text-cyan" aria-label="Has music" /> : null}
          </span>
          <time dateTime={new Date(project.updatedAt).toISOString()}>{relativeTime(project.updatedAt)}</time>
        </div>
      </div>
      {/* Above the card link, so these stay clickable. Visible on hover or keyboard focus. */}
      <div className="absolute right-2 top-2 z-10 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        <Button size="icon-sm" variant="secondary" aria-label={`Download project file for ${project.name}`} onClick={() => onExport(project)}>
          <Download />
        </Button>
        <Button size="icon-sm" variant="danger" aria-label={`Delete ${project.name}`} onClick={() => onDelete(project)}>
          <Trash2 />
        </Button>
      </div>
    </article>
  );
}
