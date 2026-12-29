import { useEffect, useState, useSyncExternalStore } from 'react';

import { useLibraryStore } from '@/state/libraryStore';
import { canvasIsHere, subscribeCanvasPresence } from '@/ui/canvas/earlyCanvasActions';

/** With no answer from the library by now, background work starts anyway. */
export const FIRST_SCREEN_WAIT_MS = 1000;
/** Animation frames stop in a background tab, where an automation client still needs the bridge. */
export const FIRST_PAINT_WAIT_MS = 250;

const waitingToWarm: Array<() => Promise<unknown>> = [];
let isFirstScreenDrawn = false;
let isWarming = false;

function warmNextWhenIdle(): void {
  const load = waitingToWarm.shift();
  isWarming = load !== undefined;
  if (!load) return;
  const warm = () => { void load().catch(() => undefined).finally(warmNextWhenIdle); };
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(warm, { timeout: 2000 });
  else window.setTimeout(warm, 50);
}

/**
 * Fetches and runs a late surface's code once the first screen is drawn, one surface per idle moment, so its first
 * open is as quick as its second. Loads that fail stay quiet: the open itself tries again and explains.
 */
export function warmAfterFirstScreen(load: () => Promise<unknown>): void {
  waitingToWarm.push(load);
  if (isFirstScreenDrawn && !isWarming) warmNextWhenIdle();
}

/**
 * False until the first screen has had the main thread to itself: the Hub's library read has settled (it decides what
 * the Hub shows), the canvas has come and one frame has been painted since. Never returns to false. For code that must
 * run on every visit but draws nothing. The automation bridge is such code: its client starts as soon as it appears, so
 * the canvas must be there to answer.
 */
export function useAfterFirstScreen(hubOpen: boolean): boolean {
  const settled = useLibraryStore((state) => state.hydrationStatus !== 'loading') || !hubOpen;
  const hasCanvas = useSyncExternalStore(subscribeCanvasPresence, canvasIsHere, canvasIsHere);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready || !hasCanvas) return;
    const start = () => {
      setReady(true);
      if (isFirstScreenDrawn) return;
      isFirstScreenDrawn = true;
      warmNextWhenIdle();
    };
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
  }, [hasCanvas, ready, settled]);
  return ready;
}
