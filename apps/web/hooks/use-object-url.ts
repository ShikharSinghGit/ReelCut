'use client';

import { useEffect } from 'react';

interface Entry {
  url: string;
  refs: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** Shared per Blob: TanStack Query returns the same Blob instance to every component showing it. */
const cache = new WeakMap<Blob, Entry>();
const RELEASE_DELAY_MS = 1000;

function scheduleRelease(blob: Blob, entry: Entry): void {
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    if (entry.refs > 0) return;
    URL.revokeObjectURL(entry.url);
    cache.delete(blob);
  }, RELEASE_DELAY_MS);
}

function acquire(blob: Blob): Entry {
  let entry = cache.get(blob);
  if (!entry) {
    entry = { url: URL.createObjectURL(blob), refs: 0, timer: undefined };
    cache.set(blob, entry);
    // If the render that created this URL never mounts, the URL is still released.
    scheduleRelease(blob, entry);
  }
  return entry;
}

/**
 * Returns an object URL for a Blob. URLs are reference-counted and revoked
 * shortly after the last component using them unmounts. The delay lets
 * StrictMode's remount, or a list re-order, reuse the URL instead of making a new one.
 */
export function useObjectUrl(blob: Blob | null | undefined): string | null {
  const url = blob ? acquire(blob).url : null;
  useEffect(() => {
    if (!blob) return;
    const entry = acquire(blob);
    entry.refs += 1;
    clearTimeout(entry.timer);
    return () => {
      entry.refs -= 1;
      if (entry.refs <= 0) scheduleRelease(blob, entry);
    };
  }, [blob]);
  return url;
}
