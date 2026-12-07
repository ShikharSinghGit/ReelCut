'use client';

import { useEffect, useState } from 'react';
import type { MediaId } from '@reelai/shared-types';
import { getServices } from '@/lib/services';

/**
 * Object URLs for a set of media items, created from stored blobs and revoked
 * when the set changes or the component unmounts. Media missing from storage
 * is left out.
 */
export function useMediaUrls(ids: readonly MediaId[]): Map<MediaId, string> | null {
  const [urls, setUrls] = useState<Map<MediaId, string> | null>(null);
  const key = [...new Set(ids)].sort().join(',');
  useEffect(() => {
    let cancelled = false;
    const created: string[] = [];
    void (async () => {
      const { repo } = await getServices();
      const map = new Map<MediaId, string>();
      for (const id of key.split(',').filter(Boolean) as MediaId[]) {
        const blob = await repo.getMediaBlob(id);
        if (!blob) continue;
        const url = URL.createObjectURL(blob);
        created.push(url);
        map.set(id, url);
      }
      if (cancelled) created.forEach((u) => URL.revokeObjectURL(u));
      else setUrls(map);
    })();
    return () => {
      cancelled = true;
      created.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [key]);
  return urls;
}
