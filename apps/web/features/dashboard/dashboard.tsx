'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, FileUp, Film, Music2, Plus, Search, Sparkles } from 'lucide-react';
import { aspectRatioValue, type ProjectSummary } from '@reelai/shared-types';
import { AppShell } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { AUDIO_ACCEPT, FileButton, VIDEO_ACCEPT } from '@/components/ui/file-button';
import { Input } from '@/components/ui/input';
import { Section } from '@/components/ui/section';
import { PROJECT_TEMPLATES } from '@/features/templates/project-templates';
import { exportProjectFile, useDeleteProject, useImportProjectFile } from '@/features/project-actions';
import { useProjects } from '@/hooks/queries';
import { useHotkey } from '@/hooks/use-hotkey';
import { describeError } from '@/lib/import-pipeline';
import { STYLE_LABELS } from '@/lib/labels';
import { relativeTime } from '@/lib/time';
import { useImportStore } from '@/stores/import-store';
import { CapabilitiesPanel } from './capabilities-panel';
import { ExportsPanel } from './exports-panel';
import { ModelsPanel } from './models-panel';
import { ProjectCard, ProjectThumb } from './project-card';
import { StoragePanel } from './storage-panel';

export function Dashboard() {
  const router = useRouter();
  const { data: projects, isLoading, error } = useProjects();
  const [query, setQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState<ProjectSummary | null>(null);
  const deleteProject = useDeleteProject();
  const importProject = useImportProjectFile();
  const addImports = useImportStore((s) => s.add);
  const resetImports = useImportStore((s) => s.reset);

  useHotkey('n', () => router.push('/projects/new'));

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? (projects ?? []).filter((p) => p.name.toLowerCase().includes(q)) : (projects ?? []);
  }, [projects, query]);
  const latest = projects?.[0] ?? null;

  /** Starts a new project with these files already importing. */
  const startWith = (files: File[], role: 'video' | 'audio') => {
    resetImports();
    addImports(files, role);
    router.push('/projects/new');
  };

  return (
    <AppShell
      eyebrow="Workspace"
      title="Studio Home"
      actions={
        <>
          <FileButton
            accept=".json,application/json"
            size="md"
            variant="ghost"
            onFiles={([file]) => file && importProject.mutate(file, { onSuccess: ({ project }) => router.push(`/projects/${project.id}`) })}
            disabled={importProject.isPending}
          >
            <FileUp /> <span className="hidden sm:inline">Open project file</span>
          </FileButton>
          <Button variant="primary" asChild>
            <Link href="/projects/new" aria-keyshortcuts="n">
              <Plus /> New project <kbd className="ml-1 hidden rounded-xs bg-white/15 px-1 font-mono text-2xs sm:inline">N</kbd>
            </Link>
          </Button>
        </>
      }
    >
      <div className="mx-auto grid max-w-[1400px] gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          {/* Start */}
          <div className="grid gap-3 md:grid-cols-[1.3fr_1fr]">
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="relative overflow-hidden rounded-md border border-accent/35 bg-panel p-5 shadow-glow"
            >
              <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 size-64 rounded-full bg-accent/25 blur-3xl" />
              <div aria-hidden className="pointer-events-none absolute -bottom-24 right-24 size-48 rounded-full bg-cyan/15 blur-3xl" />
              <div className="relative">
                <div className="flex items-center gap-2 text-2xs font-semibold uppercase tracking-[0.16em] text-accent-soft">
                  <Sparkles className="size-3.5" aria-hidden /> Create
                </div>
                <p className="mt-2 max-w-md text-lg font-semibold leading-snug tracking-tight text-fg">
                  Drop in raw clips and a song. Shape them into a beat-synced reel.
                </p>
                <p className="mt-1.5 max-w-md text-[13px] text-fg-muted">
                  Everything runs in your browser. Your footage never leaves this device.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <FileButton accept={VIDEO_ACCEPT} multiple variant="primary" onFiles={(f) => startWith(f, 'video')}>
                    <Film /> Import videos
                  </FileButton>
                  <FileButton accept={AUDIO_ACCEPT} variant="secondary" onFiles={(f) => startWith(f, 'audio')}>
                    <Music2 /> Import music
                  </FileButton>
                </div>
              </div>
            </motion.div>

            <div className="rounded-md border border-line bg-panel p-4">
              <div className="text-2xs font-semibold uppercase tracking-[0.14em] text-fg-subtle">Resume editing</div>
              {isLoading ? (
                <div className="skeleton mt-3 h-24 rounded-sm" />
              ) : latest ? (
                <Link href={`/projects/${latest.id}`} className="group mt-3 flex gap-3 rounded-sm p-1 -m-1 hover:bg-panel-2">
                  <ProjectThumb mediaId={latest.coverThumbnailKey ?? latest.coverMediaId} aspect={aspectRatioValue(latest.settings.aspectRatio)} className="h-24 w-28 shrink-0 rounded-sm" />
                  <div className="min-w-0 flex-1 py-1">
                    <div className="truncate text-sm font-semibold text-fg">{latest.name}</div>
                    <div className="mt-1 text-xs text-fg-subtle">Edited {relativeTime(latest.updatedAt)}</div>
                    <div className="mt-2 flex gap-1">
                      <Badge tone="accent">{latest.settings.aspectRatio}</Badge>
                      <Badge>{latest.videoCount} clips</Badge>
                    </div>
                    <span className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent-soft group-hover:gap-1.5">
                      Continue <ArrowRight className="size-3.5" aria-hidden />
                    </span>
                  </div>
                </Link>
              ) : (
                <p className="mt-3 text-[13px] text-fg-muted">Your most recent project shows up here.</p>
              )}
            </div>
          </div>

          {/* Recent projects */}
          <Section
            id="projects"
            title="Recent projects"
            meta={<span className="font-mono text-2xs text-fg-subtle">{projects?.length ?? 0}</span>}
            actions={
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" aria-hidden />
                <Input
                  type="search"
                  placeholder="Search projects"
                  aria-label="Search projects"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="h-7 w-44 pl-7 text-xs sm:w-56"
                />
              </div>
            }
          >
            {error ? (
              <p role="alert" className="text-[13px] text-danger">{describeError(error)}</p>
            ) : isLoading ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton h-56 rounded-md" />)}
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-10 text-center">
                <Film className="size-8 text-fg-subtle" aria-hidden />
                <p className="text-[13px] text-fg-muted">{query ? `No projects match "${query}".` : 'No projects yet. Start with your clips or a template.'}</p>
                {!query ? (
                  <Button variant="primary" asChild>
                    <Link href="/projects/new"><Plus /> New project</Link>
                  </Button>
                ) : null}
              </div>
            ) : (
              <ul className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4" aria-label="Projects">
                {filtered.map((p) => (
                  <li key={p.id}>
                    <ProjectCard project={p} onDelete={setPendingDelete} onExport={(proj) => void exportProjectFile(proj.id)} />
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {/* Templates */}
          <Section id="templates" title="Templates" meta={<span className="font-mono text-2xs text-fg-subtle">{PROJECT_TEMPLATES.length}</span>}>
            <ul className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2 lg:grid-cols-3">
              {PROJECT_TEMPLATES.map((tpl) => (
                <li key={tpl.id}>
                  <Link
                    href={`/projects/new?template=${tpl.id}`}
                    className="group flex h-full gap-3 rounded-sm border border-line bg-bg-raised p-2.5 transition-[border-color,box-shadow] hover:border-accent/50 hover:shadow-glow"
                  >
                    <div
                      aria-hidden
                      className="flex w-12 shrink-0 items-center justify-center rounded-xs"
                      style={{ background: `linear-gradient(135deg, ${tpl.swatch[0]}, ${tpl.swatch[1]})` }}
                    >
                      <span className="font-mono text-2xs font-semibold text-white/90">{tpl.settings.aspectRatio}</span>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-fg group-hover:text-accent-soft">{tpl.name}</div>
                      <div className="mt-0.5 text-xs leading-snug text-fg-subtle">{tpl.description}</div>
                      <div className="mt-1.5 font-mono text-2xs text-fg-subtle">
                        {tpl.settings.fps} fps · {tpl.settings.targetDurationSec}s · {STYLE_LABELS[tpl.settings.editingStyle].label}
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        </div>

        <aside className="space-y-5" aria-label="Status">
          <StoragePanel />
          <ExportsPanel />
          <ModelsPanel />
          <CapabilitiesPanel />
        </aside>
      </div>

      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={`Delete "${pendingDelete?.name ?? ''}"?`}
        description="This removes the project and the copies of its media stored in this browser. Your original files are not touched. This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setPendingDelete(null)}>Cancel</Button>
            <Button
              variant="danger"
              disabled={deleteProject.isPending}
              onClick={() => pendingDelete && deleteProject.mutate(pendingDelete.id, { onSettled: () => setPendingDelete(null) })}
            >
              Delete project
            </Button>
          </>
        }
      />
    </AppShell>
  );
}
