'use client';

import Link from 'next/link';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CircleAlert, ImageIcon, Keyboard, Loader2, Redo2, Save, Undo2, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { MediaAsset, Project, ProjectId } from '@reelai/shared-types';
import { timelineDuration } from '@reelai/timeline-engine';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { LogoMark } from '@/components/shell/logo';
import { queryKeys, useProject, useProjectMedia } from '@/hooks/queries';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/import-pipeline';
import type { TimelinePlayer } from '@/lib/editor/player';
import { EditorSession } from '@/lib/editor/session';
import { MlClient } from '@/lib/ml/client';
import { useModelGate } from '@/features/ai-models/model-gate';
import { PlaybackClock } from '@/lib/playback-clock';
import { relativeTime } from '@/lib/time';
import { createEditorStore } from '@/stores/editor-store';
import { toast } from '@/stores/toast-store';
import { CoverDialog } from './cover-dialog';
import { EditorContext, useEditor, useEditorContext, type EditorContextValue } from './editor-context';
import { Inspector } from './inspector';
import { LibraryPanel } from './library-panel';
import { ActiveLooks, CompareButton, PreviewCanvas, PreviewTransport, QualityBadge } from './preview-canvas';
import { TimelinePanel } from './timeline-panel';
import { SHORTCUTS, useEditorShortcuts } from './use-editor-shortcuts';

function SaveIndicator() {
  const { store } = useEditorContext();
  const save = useEditor((s) => s.save);
  const content: Record<typeof save.status, React.ReactNode> = {
    saved: <><Check className="size-3.5 text-success" aria-hidden /> {save.savedAt ? `Saved ${relativeTime(save.savedAt)}` : 'All changes saved'}</>,
    pending: <><span className="size-1.5 rounded-full bg-warning" aria-hidden /> Unsaved changes</>,
    saving: <><Loader2 className="size-3.5 animate-spin" aria-hidden /> Saving…</>,
    error: (
      <>
        <CircleAlert className="size-3.5 text-danger" aria-hidden /> Not saved: {save.message}
        <Button size="sm" variant="ghost" className="h-6 px-1.5" onClick={() => store.getState().retrySave()}>Retry</Button>
      </>
    ),
    conflict: (
      <>
        <CircleAlert className="size-3.5 text-danger" aria-hidden /> {save.message ?? 'Changed elsewhere.'}
        <Button size="sm" variant="ghost" className="h-6 px-1.5" onClick={() => window.location.reload()}>Reload</Button>
      </>
    ),
  };
  return (
    <span role="status" aria-live="polite" className={cn('flex items-center gap-1.5 text-2xs', save.status === 'error' || save.status === 'conflict' ? 'text-danger' : 'text-fg-muted')} data-testid="save-status" data-status={save.status}>
      {content[save.status]}
    </span>
  );
}

function EditorHeader({ onShortcuts, onCover }: { onShortcuts: () => void; onCover: () => void }) {
  const { store, session, project } = useEditorContext();
  const router = useRouter();
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  const undoLabel = useEditor((s) => s.undoLabel);
  const redoLabel = useEditor((s) => s.redoLabel);
  const [savingVersion, setSavingVersion] = useState(false);
  const saveVersion = async () => {
    setSavingVersion(true);
    try {
      await store.getState().flush();
      await session.saveVersion('Editor: saved version');
      toast.success('Version saved. Restore it from the project page.');
    } catch (error) {
      toast.error(describeError(error));
    } finally {
      setSavingVersion(false);
    }
  };
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-bg-raised px-3">
      <Link href={`/projects/${project.id}`} className="flex items-center gap-1.5 rounded-sm px-1.5 py-1 text-xs text-fg-muted hover:bg-panel-2 hover:text-fg" aria-label="Back to project">
        <ArrowLeft className="size-4" /> <LogoMark className="size-5" />
      </Link>
      <div className="min-w-0">
        <div className="text-2xs font-medium uppercase tracking-[0.14em] text-fg-subtle">Editor</div>
        <h1 className="truncate text-[13px] font-semibold text-fg">{project.name}</h1>
      </div>
      <div className="ml-3 hidden sm:block"><SaveIndicator /></div>
      <div className="ml-auto flex items-center gap-1">
        <Button size="icon-sm" variant="ghost" aria-label={undoLabel ? `Undo ${undoLabel}` : 'Undo'} title={undoLabel ? `Undo: ${undoLabel} (⌘Z)` : 'Nothing to undo'} disabled={!canUndo} onClick={() => store.getState().undo()}>
          <Undo2 />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label={redoLabel ? `Redo ${redoLabel}` : 'Redo'} title={redoLabel ? `Redo: ${redoLabel} (⇧⌘Z)` : 'Nothing to redo'} disabled={!canRedo} onClick={() => store.getState().redo()}>
          <Redo2 />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Keyboard shortcuts" onClick={onShortcuts}>
          <Keyboard />
        </Button>
        <Button size="sm" variant="ghost" onClick={onCover} title="Choose a cover frame and title for this reel">
          <ImageIcon /> <span className="hidden md:inline">Cover</span>
        </Button>
        <Button size="sm" variant="secondary" disabled={savingVersion} onClick={() => void saveVersion()}>
          <Save /> <span className="hidden sm:inline">Save version</span>
        </Button>
        <Button
          size="sm"
          variant="primary"
          onClick={async () => {
            // Save pending edits first, so the export renders exactly what is on screen.
            await store.getState().flush();
            if (store.getState().save.status === 'saved') router.push(`/projects/${project.id}/export`);
            else toast.error('Your latest changes are not saved yet, so the export would miss them. Retry saving first.');
          }}
        >
          <Upload /> Export
        </Button>
      </div>
    </header>
  );
}

type MobilePane = 'timeline' | 'library' | 'inspector';

/**
 * The preview and its transport. The only part of the workspace that follows
 * every timeline change, so an edit (a slider drag) does not re-render the
 * whole editor: panels subscribe to just what they show.
 */
function PreviewHost({ clock, settings, onPlayer }: { clock: PlaybackClock; settings: Project['settings']; onPlayer: (p: TimelinePlayer | null) => void }) {
  const { media, player } = useEditorContext();
  const timeline = useEditor((s) => s.timeline);
  const [playing, setPlaying] = useState(false);
  return (
    <main className="flex min-h-0 min-w-0 flex-col gap-2 p-3">
      <div className="relative min-h-0 flex-1">
        <PreviewCanvas className="absolute inset-0" timeline={timeline} media={media} settings={settings} clock={clock} onPlayer={onPlayer} onPlaying={setPlaying} />
        <ActiveLooks />
      </div>
      <PreviewTransport player={player} clock={clock} playing={playing} duration={timelineDuration(timeline)} fps={settings.fps}>
        <QualityBadge player={player} />
        <CompareButton player={player} />
      </PreviewTransport>
    </main>
  );
}

const Workspace = memo(function Workspace({ project, media: initialMedia }: { project: Project; media: MediaAsset[] }) {
  const qc = useQueryClient();
  const [clock] = useState(() => new PlaybackClock());
  const [session] = useState(() => new EditorSession(project, (saved) => qc.setQueryData(queryKeys.project(saved.id), saved)));
  const [store] = useState(() => createEditorStore({ timeline: project.timeline, media: initialMedia, save: session.saveTimeline }));
  const [media, setMedia] = useState(initialMedia);
  const [player, setPlayer] = useState<TimelinePlayer | null>(null);
  const [shortcuts, setShortcuts] = useState(false);
  const [cover, setCover] = useState(false);
  const addMedia = useCallback(
    (asset: MediaAsset) => {
      store.getState().registerMedia(asset);
      setMedia((m) => [...m, asset]);
      void qc.invalidateQueries({ queryKey: queryKeys.media(project.id) });
    },
    [store, qc, project.id],
  );
  const [pane, setPane] = useState<MobilePane>('timeline');
  const [ml] = useState(() => new MlClient());
  const gate = useModelGate();
  useEffect(() => () => ml.dispose(), [ml]);
  const mediaById = useMemo(() => new Map(media.map((m) => [m.id as string, m])), [media]);
  const value: EditorContextValue = useMemo(
    () => ({ store, clock, session, project, media, mediaById, player, ml, requestModel: gate.request, addMedia }),
    [store, clock, session, project, media, mediaById, player, ml, gate.request, addMedia],
  );

  useEditorShortcuts(store, clock, player, project.settings.fps);

  useEffect(() => {
    const { repairs } = store.getState();
    if (repairs.length) toast.info(`The timeline needed repairs: ${repairs.join(' ')}`);
    const unsubscribe = store.subscribe((s, prev) => {
      if (s.error && s.error !== prev.error) toast.error(s.error.message);
    });
    const onHide = () => void store.getState().flush();
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const status = store.getState().save.status;
      if (status === 'pending' || status === 'saving' || status === 'error') {
        void store.getState().flush();
        e.preventDefault();
      }
    };
    window.addEventListener('pagehide', onHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      unsubscribe();
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onHide);
      store.getState().dispose();
    };
  }, [store]);

  useEffect(() => {
    document.title = `Edit ${project.name} · ReelAI Studio`;
  }, [project.name]);

  return (
    <EditorContext.Provider value={value}>
      <div className="flex h-dvh flex-col overflow-hidden bg-bg">
        <EditorHeader onShortcuts={() => setShortcuts(true)} onCover={() => setCover(true)} />
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(240px,40%)]">
          <div className="grid min-h-0 min-w-0 grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)_320px]">
            <aside aria-label="Library" className="hidden min-h-0 border-r border-line bg-panel lg:block">
              <LibraryPanel />
            </aside>
            <PreviewHost clock={clock} settings={project.settings} onPlayer={setPlayer} />
            <aside aria-label="Inspector" className="hidden min-h-0 overflow-y-auto border-l border-line bg-panel lg:block">
              <Inspector />
            </aside>
          </div>
          <div className="flex min-h-0 min-w-0 flex-col border-t border-line">
            <div role="tablist" aria-label="Panel" className="flex shrink-0 border-b border-line lg:hidden">
              {(['timeline', 'library', 'inspector'] as const).map((p) => (
                <button key={p} role="tab" type="button" aria-selected={pane === p} onClick={() => setPane(p)} className={cn('flex-1 py-1.5 text-2xs font-semibold uppercase tracking-[0.1em] text-fg-subtle', pane === p && 'border-b-2 border-accent text-fg')}>
                  {p}
                </button>
              ))}
            </div>
            <div className={cn('min-h-0 flex-1', pane !== 'timeline' && 'hidden lg:block')}>
              <TimelinePanel />
            </div>
            {pane === 'library' ? <div className="min-h-0 flex-1 overflow-hidden bg-panel lg:hidden"><LibraryPanel /></div> : null}
            {pane === 'inspector' ? <div className="min-h-0 flex-1 overflow-y-auto bg-panel lg:hidden"><Inspector /></div> : null}
          </div>
        </div>
      </div>
      {gate.dialog}
      {cover ? <CoverDialog open={cover} onOpenChange={setCover} /> : null}
      <Dialog open={shortcuts} onOpenChange={setShortcuts} title="Keyboard shortcuts">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
          {SHORTCUTS.map(([k, v]) => (
            <div key={k} className="contents">
              <dt><kbd className="rounded-xs border border-line-strong bg-panel-2 px-1.5 py-0.5 font-mono text-2xs text-fg">{k}</kbd></dt>
              <dd className="text-fg-muted">{v}</dd>
            </div>
          ))}
        </dl>
      </Dialog>
    </EditorContext.Provider>
  );
});

/** Loads the project once and opens the editor on it. */
export function Editor({ projectId }: { projectId: ProjectId }) {
  const { data: project, error } = useProject(projectId);
  const { data: media, error: mediaError } = useProjectMedia(projectId);
  const [initial, setInitial] = useState<{ project: Project; media: MediaAsset[] } | null>(null);
  if (!initial && project && media) setInitial({ project, media });

  if (error || mediaError) {
    return (
      <div role="alert" className="mx-auto mt-24 max-w-md rounded-md border border-line bg-panel p-6 text-center">
        <p className="text-sm text-fg">{describeError(error ?? mediaError)}</p>
        <Button className="mt-4" variant="secondary" asChild>
          <Link href="/">Back to Studio Home</Link>
        </Button>
      </div>
    );
  }
  if (!initial) {
    return (
      <div className="flex h-dvh flex-col gap-3 p-3" aria-busy="true" aria-label="Loading the editor">
        <div className="skeleton h-10 rounded-sm" />
        <div className="skeleton min-h-0 flex-1 rounded-sm" />
        <div className="skeleton h-64 rounded-sm" />
      </div>
    );
  }
  // The editor keeps working on its own copy from here; it saves through its session.
  return <Workspace project={initial.project} media={initial.media} />;
}
