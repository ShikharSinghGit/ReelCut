'use client';

import { useEffect, useState } from 'react';
import type { PlaybackClock } from '@/lib/playback-clock';

/**
 * The playhead time as React state, for panels that show values at the
 * playhead (the inspector). Updates are throttled, because the clock ticks
 * every frame during playback.
 */
export function usePlayhead(clock: PlaybackClock, throttleMs = 120): number {
  const [time, setTime] = useState(clock.time);
  useEffect(() => {
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = clock.subscribe((t) => {
      const now = performance.now();
      clearTimeout(timer);
      if (now - last >= throttleMs) {
        last = now;
        setTime(t);
      } else {
        timer = setTimeout(() => setTime(clock.time), throttleMs);
      }
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [clock, throttleMs]);
  return time;
}
