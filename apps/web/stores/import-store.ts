import { create } from 'zustand';
import type { MediaKind } from '@reelai/shared-types';
import { describeError, processMediaFile, type ImportDeps, type ImportStage, type ProcessedMedia, type ReadyMedia } from '@/lib/import-pipeline';

export type ImportStatus = 'queued' | ImportStage | 'ready' | 'error';

export interface ImportItem {
  id: string;
  file: File;
  role: MediaKind;
  status: ImportStatus;
  result: ProcessedMedia | null;
  error: string | null;
}

interface ImportState {
  items: ImportItem[];
  /** Adds files and starts processing. Adding music replaces any earlier music file. */
  add: (files: readonly File[], role: MediaKind) => void;
  remove: (id: string) => void;
  retry: (id: string) => void;
  reset: () => void;
}

const MAX_CONCURRENT = 2;
const controllers = new Map<string, AbortController>();
let deps: ImportDeps | null = null;

/** Sets the pipeline dependencies. Browser code passes the real ones; tests pass fakes. */
export function configureImportDeps(next: ImportDeps): void {
  deps = next;
}

export const useImportStore = create<ImportState>((set, get) => {
  const patch = (id: string, change: Partial<ImportItem>) =>
    set({ items: get().items.map((item) => (item.id === id ? { ...item, ...change } : item)) });

  const pump = () => {
    if (!deps) return;
    const active = get().items.filter((i) => i.status === 'checking' || i.status === 'probing' || i.status === 'thumbnail').length;
    const next = get().items.filter((i) => i.status === 'queued').slice(0, Math.max(0, MAX_CONCURRENT - active));
    for (const item of next) void run(item, deps);
  };

  const run = async (item: ImportItem, pipeline: ImportDeps) => {
    const controller = new AbortController();
    controllers.set(item.id, controller);
    patch(item.id, { status: 'checking' });
    try {
      const result = await processMediaFile(item.file, item.role, pipeline, controller.signal, (stage) => {
        if (!controller.signal.aborted) patch(item.id, { status: stage });
      });
      if (!controller.signal.aborted) patch(item.id, { status: 'ready', result });
    } catch (error) {
      if (!controller.signal.aborted) patch(item.id, { status: 'error', error: describeError(error) });
    } finally {
      controllers.delete(item.id);
      pump();
    }
  };

  const cancel = (id: string) => {
    controllers.get(id)?.abort();
    controllers.delete(id);
  };

  return {
    items: [],
    add: (files, role) => {
      if (files.length === 0) return;
      const limit = deps?.limits.maxVideosPerProject ?? Infinity;
      let items = get().items;
      if (role === 'audio') {
        for (const old of items.filter((i) => i.role === 'audio')) cancel(old.id);
        items = items.filter((i) => i.role !== 'audio');
      }
      const accepted = role === 'audio' ? files.slice(0, 1) : files;
      const existingVideos = items.filter((i) => i.role === 'video' && i.status !== 'error').length;
      const added = accepted.map((file, index): ImportItem => {
        const overLimit = role === 'video' && existingVideos + index >= limit;
        return {
          id: crypto.randomUUID(),
          file,
          role,
          status: overLimit ? 'error' : 'queued',
          result: null,
          error: overLimit ? `A project can hold up to ${limit} clips.` : null,
        };
      });
      set({ items: [...items, ...added] });
      pump();
    },
    remove: (id) => {
      cancel(id);
      set({ items: get().items.filter((i) => i.id !== id) });
      pump();
    },
    retry: (id) => {
      const item = get().items.find((i) => i.id === id);
      const limit = deps?.limits.maxVideosPerProject ?? Infinity;
      const videos = get().items.filter((i) => i.role === 'video' && i.status !== 'error').length;
      if (!item || (item.role === 'video' && videos >= limit)) return;
      patch(id, { status: 'queued', error: null, result: null });
      pump();
    },
    reset: () => {
      for (const id of [...controllers.keys()]) cancel(id);
      set({ items: [] });
    },
  };
});

export function readyMedia(items: readonly ImportItem[]): ReadyMedia[] {
  return items.flatMap((item) => (item.status === 'ready' && item.result ? [{ ...item.result, file: item.file, role: item.role }] : []));
}

export function isBusy(items: readonly ImportItem[]): boolean {
  return items.some((i) => i.status === 'queued' || i.status === 'checking' || i.status === 'probing' || i.status === 'thumbnail');
}
