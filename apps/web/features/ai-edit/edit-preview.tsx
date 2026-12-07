'use client';

import Link from 'next/link';
import { useState } from 'react';
import { SquarePen } from 'lucide-react';
import type { MediaAsset, Project } from '@reelai/shared-types';
import { timelineDuration } from '@reelai/timeline-engine';
import { Button } from '@/components/ui/button';
import { PreviewCanvas, PreviewTransport } from '@/features/editor/preview-canvas';
import type { TimelinePlayer } from '@/lib/editor/player';
import type { PlaybackClock } from '@/lib/playback-clock';

/**
 * Plays the project's timeline as the editor renders it: the AI edit plus any
 * changes made in the editor, with every effect, filter and transition.
 */
export function EditPreview({ project, media, clock }: { project: Project; media: readonly MediaAsset[]; clock: PlaybackClock }) {
  const [player, setPlayer] = useState<TimelinePlayer | null>(null);
  const [playing, setPlaying] = useState(false);
  return (
    <div className="space-y-2">
      <div className="rounded-sm bg-black/60 p-2">
        <PreviewCanvas
          className="h-[min(52vh,480px)] w-full"
          timeline={project.timeline}
          media={media}
          settings={project.settings}
          clock={clock}
          onPlayer={setPlayer}
          onPlaying={setPlaying}
        />
      </div>
      <PreviewTransport player={player} clock={clock} playing={playing} duration={timelineDuration(project.timeline)} fps={project.settings.fps}>
        <Button size="sm" variant="secondary" asChild>
          <Link href={`/projects/${project.id}/edit`}>
            <SquarePen /> Open in editor
          </Link>
        </Button>
      </PreviewTransport>
    </div>
  );
}
