import { useEffect, useState } from 'react';

import { useLibraryStore } from '@/state/libraryStore';

/** With no answer from the library by now, background work starts anyway. */
export const FIRST_SCREEN_WAIT_MS = 1000;
/** Animation frames stop in a background tab, where an automation client still needs the bridge. */
export const FIRST_PAINT_WAIT_MS = 250;

/**
 * False until the first screen has had the main thread to itself: the Hub's library read has settled (it decides what
 * the Hub shows) and one frame has been painted since. Never returns to false. For code that must run on every visit
 * but draws nothing.
 */
export function useAfterFirstScreen(hubOpen: boolean): boolean {
  const settled = useLibraryStore((state) => state.hydrationStatus !== 'loading') || !hubOpen;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    const start = () => setReady(true);
    if (!settled) {
      const timer = window.setTimeout(start, FIRST_SCREEN_WAIT_MS);
      return () => window.clearTimeout(timer);
    }
    let afterPaint: number | null = null;
    // A timeout queued inside a frame runs after that frame is painted.
    const frame = window.requestAnimationFrame(() => { afterPaint = window.setTimeout(start, 0); });
    const fallback = window.setTimeout(start, FIRST_PAINT_WAIT_MS);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(fallback);
      if (afterPaint !== null) window.clearTimeout(afterPaint);
    };
  }, [ready, settled]);
  return ready;
}
