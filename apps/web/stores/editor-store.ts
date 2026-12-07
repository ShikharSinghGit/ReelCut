import { createStore, type StoreApi } from 'zustand/vanilla';
import { toAppError, type MediaAsset, type MediaId, type Timeline } from '@reelai/shared-types';
import { History, repairTimeline, type EditContext } from '@reelai/timeline-engine';
import { Autosaver, type SaveState } from '@/lib/editor/autosave';

/** Pixels per second at zoom 1. */
export const BASE_PX_PER_SEC = 60;
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 12;

export interface EditorSelection {
  clipId: string | null;
}

export interface EditorState {
  timeline: Timeline;
  selection: EditorSelection;
  zoom: number;
  snapping: boolean;
  /** Caption template for new captions and the Styles tab. */
  captionTemplateId: string;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  save: SaveState;
  /** Fixes made while loading a damaged timeline, shown once. */
  repairs: string[];
  /** Last edit error, for the toast. */
  error: { message: string; at: number } | null;
  /** True while the preview shows the original, without looks, for comparison. */
  comparing: boolean;

  /**
   * Applies an edit. `key` merges rapid edits (a slider drag) into one undo
   * step. Returns false and records the error if the edit is invalid.
   */
  apply: (label: string, edit: (timeline: Timeline, ctx: EditContext) => Timeline, key?: string) => boolean;
  undo: () => void;
  redo: () => void;
  /** Ends a merge in progress, for example when a drag ends. */
  seal: () => void;
  select: (clipId: string | null) => void;
  setZoom: (zoom: number) => void;
  setSnapping: (on: boolean) => void;
  setCaptionTemplate: (id: string) => void;
  /** Makes media added during the session (a recorded voiceover) usable in edits. */
  registerMedia: (asset: MediaAsset) => void;
  setComparing: (on: boolean) => void;
  flush: () => Promise<void>;
  retrySave: () => void;
  dispose: () => void;
}

export type EditorStore = StoreApi<EditorState>;

/** The template of existing captions, so restyling and regenerating keep the look. */
function initialCaptionTemplate(timeline: Timeline): string {
  for (const t of timeline.tracks) for (const c of t.clips) if (c.kind === 'text' && c.templateId) return c.templateId;
  return 'bold-pop';
}

export function editContext(media: readonly MediaAsset[] | Map<MediaId, MediaAsset>): EditContext {
  const byId = media instanceof Map ? media : new Map(media.map((m) => [m.id, m]));
  return {
    media: (id: MediaId) => {
      const m = byId.get(id);
      return m ? { kind: m.kind, durationSec: m.metadata.durationSec } : null;
    },
  };
}

interface CreateOptions {
  timeline: Timeline;
  media: readonly MediaAsset[];
  /** Persists a timeline. `edits` counts the changes it contains. */
  save: (timeline: Timeline, edits: number) => Promise<void>;
  autosaveDelayMs?: number;
}

/**
 * State of one editor session. The timeline and its history live here; every
 * change goes through timeline-engine's pure edits, so the store holds no
 * editing logic of its own. Changes are autosaved.
 */
export function createEditorStore({ timeline: initial, media, save, autosaveDelayMs }: CreateOptions): EditorStore {
  const ids = new Set(media.map((m) => m.id as string));
  // Damaged or older timelines are repaired once, on open. The repair is saved with the first edit.
  const { timeline, fixes } = repairTimeline(initial, ids);
  const history = new History<Timeline>(timeline);
  // Live map, so media registered later is known to edits.
  const mediaById = new Map(media.map((m) => [m.id, m]));
  const ctx = editContext(mediaById);

  return createStore<EditorState>((set, get) => {
    const autosaver = new Autosaver(save, (state) => set({ save: state }), autosaveDelayMs);

    const publish = (edits: number) => {
      const tl = history.present;
      set({ timeline: tl, canUndo: history.canUndo, canRedo: history.canRedo, undoLabel: history.undoLabel, redoLabel: history.redoLabel });
      // Drop a selection whose clip no longer exists.
      const sel = get().selection.clipId;
      if (sel && !tl.tracks.some((t) => t.clips.some((c) => c.id === sel))) set({ selection: { clipId: null } });
      autosaver.schedule(tl, edits);
    };

    return {
      timeline,
      selection: { clipId: null },
      zoom: 1,
      snapping: true,
      captionTemplateId: initialCaptionTemplate(timeline),
      canUndo: false,
      canRedo: false,
      undoLabel: null,
      redoLabel: null,
      save: { status: 'saved', message: null, savedAt: null },
      repairs: fixes,
      error: null,
      comparing: false,

      apply: (label, edit, key) => {
        try {
          const next = edit(history.present, ctx);
          if (history.push(next, label, key ?? null)) publish(1);
          return true;
        } catch (error) {
          set({ error: { message: toAppError(error).message, at: Date.now() } });
          return false;
        }
      },
      undo: () => {
        if (history.undo() !== null) publish(1);
      },
      redo: () => {
        if (history.redo() !== null) publish(1);
      },
      seal: () => history.seal(),
      select: (clipId) => set({ selection: { clipId } }),
      setZoom: (zoom) => set({ zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) }),
      setSnapping: (snapping) => set({ snapping }),
      setCaptionTemplate: (captionTemplateId) => set({ captionTemplateId }),
      registerMedia: (asset) => void mediaById.set(asset.id, asset),
      setComparing: (comparing) => set({ comparing }),
      flush: () => autosaver.flush(),
      retrySave: () => autosaver.retry(),
      dispose: () => {
        void autosaver.flush().finally(() => autosaver.dispose());
      },
    };
  });
}
