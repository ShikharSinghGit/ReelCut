'use client';

import { useEffect } from 'react';
import { findClip, moveClip, reorderClip, timelineDuration } from '@reelai/timeline-engine';
import type { TimelinePlayer } from '@/lib/editor/player';
import type { PlaybackClock } from '@/lib/playback-clock';
import type { EditorStore } from '@/stores/editor-store';
import { deleteSelected, duplicateSelected, splitAtPlayhead } from './editor-actions';

/** Keys belong to the focused control when it is a field, slider, menu or similar. */
function ownsKeys(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return true;
  const role = target.getAttribute('role');
  return role !== null && ['slider', 'radio', 'tab', 'menuitem', 'option', 'spinbutton', 'textbox', 'combobox'].includes(role);
}

const activates = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.tagName === 'BUTTON' || target.tagName === 'A' || target.getAttribute('role') === 'button');

export const SHORTCUTS: [string, string][] = [
  ['Space', 'Play or pause'],
  ['S', 'Split at the playhead'],
  ['Delete', 'Delete the selected clip'],
  ['⌘/Ctrl + D', 'Duplicate the selected clip'],
  ['⌘/Ctrl + Z', 'Undo'],
  ['⌘/Ctrl + Shift + Z', 'Redo'],
  ['← / →', 'Previous or next frame'],
  ['Shift + ← / →', 'Back or forward one second'],
  ['Alt + ← / →', 'Nudge the selected clip (reorders on the main track)'],
  ['Home / End', 'Start or end of the edit'],
  ['+ / −', 'Zoom the timeline'],
  ['Esc', 'Clear the selection'],
  ['\\ (hold)', 'Compare with the original, without filters and effects'],
];

export function useEditorShortcuts(store: EditorStore, clock: PlaybackClock, player: TimelinePlayer | null, fps: number): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (ownsKeys(e.target)) return;
      const state = store.getState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const done = () => e.preventDefault();
      if (mod) {
        if (key === 'z') {
          done();
          if (e.shiftKey) state.redo();
          else state.undo();
        } else if (key === 'y') {
          done();
          state.redo();
        } else if (key === 'd') {
          done();
          duplicateSelected(store);
        }
        return;
      }
      if (e.key === ' ') {
        if (activates(e.target)) return;
        done();
        player?.toggle();
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const dir = e.key === 'ArrowLeft' ? -1 : 1;
        done();
        if (e.altKey) {
          const id = state.selection.clipId;
          const loc = id ? findClip(state.timeline, id) : null;
          if (!loc || !id) return;
          if (loc.track.magnetic) state.apply('Reorder clip', (tl) => reorderClip(tl, id, loc.index + dir));
          else state.apply('Nudge clip', (tl, ctx) => moveClip(tl, id, loc.track.id, Math.max(0, loc.clip.start + dir / fps), ctx), `${id}:nudge`);
          return;
        }
        player?.pause();
        const t = e.shiftKey ? clock.time + dir : Math.round((clock.time + dir / fps) * fps) / fps;
        clock.seek(Math.max(0, t));
        return;
      }
      if (activates(e.target) && (e.key === 'Enter')) return;
      switch (e.key) {
        case 's':
        case 'S':
          done();
          splitAtPlayhead(store, clock.time);
          break;
        case 'Delete':
        case 'Backspace':
          if (!state.selection.clipId) return;
          done();
          deleteSelected(store);
          break;
        case 'Home':
          done();
          clock.seek(0);
          break;
        case 'End':
          done();
          clock.seek(timelineDuration(state.timeline));
          break;
        case '+':
        case '=':
          done();
          state.setZoom(state.zoom * 1.5);
          break;
        case '-':
        case '_':
          done();
          state.setZoom(state.zoom / 1.5);
          break;
        case 'Escape':
          state.select(null);
          break;
        case '\\':
          done();
          if (!e.repeat) {
            player?.setBypass(true);
            state.setComparing(true);
          }
          break;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== '\\' || !store.getState().comparing) return;
      player?.setBypass(false);
      store.getState().setComparing(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [store, clock, player, fps]);
}
