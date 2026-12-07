'use client';

import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import type { MediaAsset, Project } from '@reelai/shared-types';
import type { TimelinePlayer } from '@/lib/editor/player';
import type { MlClient } from '@/lib/ml/client';
import type { EditorSession } from '@/lib/editor/session';
import type { PlaybackClock } from '@/lib/playback-clock';
import type { EditorState, EditorStore } from '@/stores/editor-store';

export interface EditorContextValue {
  store: EditorStore;
  clock: PlaybackClock;
  session: EditorSession;
  project: Project;
  media: readonly MediaAsset[];
  mediaById: ReadonlyMap<string, MediaAsset>;
  player: TimelinePlayer | null;
  /** On-device AI models (captions, subject detection), loaded on first use. */
  ml: MlClient;
  /** Asks for consent before a model's first download. Resolves false if declined. */
  requestModel: (modelId: string) => Promise<boolean>;
  /** Adds media created during the session (a recorded voiceover) to the library and to edits. */
  addMedia: (asset: MediaAsset) => void;
}

export const EditorContext = createContext<EditorContextValue | null>(null);

export function useEditorContext(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error('useEditorContext must be used inside the editor');
  return ctx;
}

/** Subscribes to part of the editor state. */
export function useEditor<T>(selector: (state: EditorState) => T): T {
  return useStore(useEditorContext().store, selector);
}
