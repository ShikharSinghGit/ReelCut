'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Download, Film, History, Music2, Pencil, Plus, Settings2, SquarePen, Trash2, TriangleAlert, Upload } from 'lucide-react';
import { formatDuration, outputDimensions, type MediaId, type ProjectId, type ProjectSettings } from '@reelai/shared-types';
import { AppShell } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { AUDIO_ACCEPT, FileButton, VIDEO_ACCEPT } from '@/components/ui/file-button';
import { Input, Label } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Section } from '@/components/ui/section';
import { exportProjectFile, useDeleteProject } from '@/features/project-actions';
import { FormatStep, StyleStep } from '@/features/project-wizard/settings-steps';
import { useCapabilities, useMediaCheck, useProject, useProjectMedia, useSnapshots } from '@/hooks/queries';
import { describeError } from '@/lib/import-pipeline';
import { AUTOMATION_LABELS, intensityLabel, STYLE_LABELS } from '@/lib/labels';
import { relativeTime } from '@/lib/time';
import { MediaTile } from './media-section';
import { AnalyseClipsButton } from './analyse-clips-button';
import { MusicAnalysis } from '@/features/analysis/music-analysis';
import { AiEditSection } from '@/features/ai-edit/ai-edit-section';
import {
  useAddMedia,
  useRelinkMedia,
  useRemoveMedia,
  useRenameProject,
  useRestoreVersion,
  useSaveVersion,
  useUpdateSettings,
} from './use-project-mutations';

export function ProjectOverview({ projectId }: { projectId: ProjectId }) {
  const router = useRouter();
  const { data: project, error, isLoading } = useProject(projectId);
  const { data: media = [] } = useProjectMedia(projectId);
  const { data: check } = useMediaCheck(projectId);
  const { data: snapshots = [] } = useSnapshots(projectId);
  const { data: caps } = useCapabilities();

  const removeMedia = useRemoveMedia(projectId);
  const relink = useRelinkMedia(projectId);
  const rename = useRenameProject(projectId);
  const updateSettings = useUpdateSettings(projectId);
  const saveVersion = useSaveVersion(projectId);
  const restore = useRestoreVersion(projectId);
  const deleteProject = useDeleteProject();
  const adder = useAddMedia(projectId, project?.videoIds.length ?? 0);

  const [renaming, setRenaming] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProjectSettings | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const missing = useMemo(() => new Set<MediaId>(check?.missing.map((m) => m.id) ?? []), [check]);
  const videos = media.filter((m) => m.kind === 'video');
  const music = media.find((m) => m.kind === 'audio') ?? null;
  const footage = videos.reduce((sum, v) => sum + v.metadata.durationSec, 0);

  useEffect(() => {
    if (project) document.title = `${project.name} · ReelAI Studio`;
  }, [project]);

  if (error) {
    return (
      <AppShell title="Project unavailable">
        <div role="alert" className="mx-auto mt-16 max-w-md rounded-md border border-line bg-panel p-6 text-center">
          <p className="text-sm text-fg">{describeError(error)}</p>
          <Button className="mt-4" variant="secondary" asChild>
            <Link href="/">Back to Studio Home</Link>
          </Button>
        </div>
      </AppShell>
    );
  }
  if (isLoading || !project) {
    return (
      <AppShell title="Loading project…">
        <div className="mx-auto grid max-w-[1400px] gap-5 lg:grid-cols-[1fr_340px]">
          <div className="skeleton h-80 rounded-md" />
          <div className="skeleton h-80 rounded-md" />
        </div>
      </AppShell>
    );
  }

  const { settings } = project;
  const dims = outputDimensions(settings.aspectRatio, settings.resolution);

  return (
    <AppShell
      eyebrow="Project"
      title={
        <span className="flex items-center gap-2">
          {project.name}
          <Button size="icon-sm" variant="ghost" aria-label="Rename project" onClick={() => setRenaming(project.name)}>
            <Pencil />
          </Button>
        </span>
      }
      actions={
        <>
          <Button variant="primary" asChild>
            <Link href={`/projects/${project.id}/edit`}>
              <SquarePen /> <span className="hidden sm:inline">Open editor</span>
            </Link>
          </Button>
          <Button variant="secondary" asChild>
            <Link href={`/projects/${project.id}/export`}>
              <Upload /> <span className="hidden sm:inline">Export video</span>
            </Link>
          </Button>
          <Button variant="ghost" onClick={() => void exportProjectFile(project.id)}>
            <Download /> <span className="hidden sm:inline">Project file</span>
          </Button>
          <Button variant="ghost" aria-label="Delete project" onClick={() => setConfirmDelete(true)}>
            <Trash2 />
          </Button>
        </>
      }
    >
      <div className="mx-auto grid max-w-[1400px] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          {check && check.missing.length > 0 ? (
            <div role="alert" className="flex gap-3 rounded-md border border-warning/40 bg-warning/5 p-3.5 text-[13px]">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <div>
                <p className="font-medium text-warning">
                  {check.missing.length} media {check.missing.length === 1 ? 'file is' : 'files are'} missing from browser storage.
                </p>
                <p className="mt-0.5 text-fg-muted">
                  The browser may have cleared them, or this project was imported from a file. Re-link each one to its original file below.
                </p>
              </div>
            </div>
          ) : null}

          {adder.progress ? (
            <div className="flex items-center gap-3 rounded-md border border-line bg-panel p-3">
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="truncate text-xs text-fg-muted">
                  Importing <span className="text-fg">{adder.progress.name}</span> ({adder.progress.done + 1}/{adder.progress.total})
                </p>
                <Progress value={adder.progress.done / adder.progress.total} label="Import progress" />
              </div>
              <Button size="sm" variant="outline" onClick={adder.cancel}>Cancel</Button>
            </div>
          ) : null}

          {videos.length > 0 ? <AiEditSection project={project} media={media} /> : null}

          <Section
            id="clips"
            title="Video clips"
            meta={<span className="font-mono text-2xs text-fg-subtle">{videos.length} · {formatDuration(footage)}</span>}
            actions={
              <>
                <AnalyseClipsButton videoIds={videos.filter((v) => !missing.has(v.id)).map((v) => v.id)} />
                <FileButton accept={VIDEO_ACCEPT} multiple size="sm" variant="secondary" disabled={adder.progress !== null} onFiles={(f) => void adder.add(f, 'video')}>
                  <Plus /> Add clips
                </FileButton>
              </>
            }
          >
            {videos.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center text-[13px] text-fg-muted">
                <Film className="size-7 text-fg-subtle" aria-hidden />
                No clips yet. Add the raw footage you want to edit.
              </div>
            ) : (
              <ul className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2 xl:grid-cols-3" aria-label="Video clips">
                {videos.map((asset) => (
                  <MediaTile
                    key={asset.id}
                    asset={asset}
                    missing={missing.has(asset.id)}
                    onRemove={() => removeMedia.mutate(asset.id)}
                    onRelink={(file) => relink.mutate({ mediaId: asset.id, file })}
                  />
                ))}
              </ul>
            )}
          </Section>

          <Section
            id="music"
            title="Music"
            actions={
              <FileButton accept={AUDIO_ACCEPT} size="sm" variant="secondary" disabled={adder.progress !== null} onFiles={(f) => void adder.add(f, 'audio')}>
                <Music2 /> {music ? 'Replace' : 'Add music'}
              </FileButton>
            }
          >
            {music ? (
              <div className="grid gap-4 xl:grid-cols-[220px_minmax(0,1fr)]">
                <ul aria-label="Music">
                  <MediaTile
                    asset={music}
                    missing={missing.has(music.id)}
                    onRemove={() => removeMedia.mutate(music.id)}
                    onRelink={(file) => relink.mutate({ mediaId: music.id, file })}
                  />
                </ul>
                {missing.has(music.id) ? null : <MusicAnalysis music={music} />}
              </div>
            ) : (
              <p className="text-[13px] text-fg-muted">No music yet. A track lets the AI cut your clips on the beat.</p>
            )}
          </Section>


        </div>

        <aside className="space-y-5" aria-label="Project details">
          <Section
            title="Settings"
            actions={
              <Button size="sm" variant="ghost" onClick={() => setEditing(settings)}>
                <Settings2 /> Edit
              </Button>
            }
          >
            <dl className="space-y-2 text-xs">
              {[
                ['Aspect', settings.aspectRatio],
                ['Resolution', `${settings.resolution} · ${dims.width}×${dims.height}`],
                ['Frame rate', `${settings.fps} fps`],
                ['Target length', `${settings.targetDurationSec}s`],
                ['Style', STYLE_LABELS[settings.editingStyle].label],
                ['AI intensity', `${Math.round(settings.aiIntensity * 100)}% · ${intensityLabel(settings.aiIntensity)}`],
                ['Automation', AUTOMATION_LABELS[settings.automationLevel].label],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-fg-subtle">{k}</dt>
                  <dd className="text-right font-mono text-fg">{v}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section
            title="Versions"
            meta={<History className="size-3.5 text-fg-subtle" aria-hidden />}
            actions={
              <Button size="sm" variant="ghost" disabled={saveVersion.isPending} onClick={() => saveVersion.mutate(null)}>
                Save version
              </Button>
            }
          >
            <p className="mb-2 text-2xs text-fg-subtle">Revision {project.revision} · saved {relativeTime(project.updatedAt)}</p>
            {snapshots.length === 0 ? (
              <p className="text-xs text-fg-muted">No saved versions yet. Save one before big changes.</p>
            ) : (
              <ul className="max-h-64 divide-y divide-line overflow-y-auto">
                {snapshots.map((s) => (
                  <li key={s.revision} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                    <div className="min-w-0">
                      <div className="truncate text-fg">{s.label ?? `Revision ${s.revision}`}</div>
                      <div className="text-2xs text-fg-subtle">{relativeTime(s.savedAt)}</div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={restore.isPending || s.revision === project.revision}
                      onClick={() => restore.mutate(s.revision)}
                      aria-label={`Restore ${s.label ?? `revision ${s.revision}`}`}
                    >
                      {s.revision === project.revision ? 'Current' : 'Restore'}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </aside>
      </div>

      <Dialog
        open={renaming !== null}
        onOpenChange={(open) => !open && setRenaming(null)}
        title="Rename project"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!renaming?.trim() || rename.isPending}
              onClick={() => renaming && rename.mutate(renaming, { onSuccess: () => setRenaming(null) })}
            >
              Save
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (renaming?.trim()) rename.mutate(renaming, { onSuccess: () => setRenaming(null) });
          }}
          className="space-y-1.5"
        >
          <Label htmlFor="rename-input">Name</Label>
          <Input id="rename-input" autoFocus maxLength={120} value={renaming ?? ''} onChange={(e) => setRenaming(e.target.value)} />
        </form>
      </Dialog>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title="Project settings"
        description="Changing settings saves a restorable version first."
        className="w-[min(94vw,760px)]"
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={updateSettings.isPending}
              onClick={() => editing && updateSettings.mutate(editing, { onSuccess: () => setEditing(null) })}
            >
              Save settings
            </Button>
          </>
        }
      >
        {editing ? (
          <div className="max-h-[60vh] space-y-8 overflow-y-auto pr-1">
            <FormatStep
              settings={editing}
              update={(k, v) => setEditing((s) => (s ? { ...s, [k]: v } : s))}
              maxResolution={caps?.maxExportResolution ?? null}
            />
            <StyleStep settings={editing} update={(k, v) => setEditing((s) => (s ? { ...s, [k]: v } : s))} />
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete "${project.name}"?`}
        description="This removes the project and the copies of its media stored in this browser. Your original files are not touched. This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button
              variant="danger"
              disabled={deleteProject.isPending}
              onClick={() => deleteProject.mutate(project.id, { onSuccess: () => router.push('/') })}
            >
              Delete project
            </Button>
          </>
        }
      />
    </AppShell>
  );
}
