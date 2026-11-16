import { useCallback, useEffect, useState } from 'react';
import type * as SelectionOutline from './selectionOutline';

type Outline = Pick<typeof SelectionOutline, 'advanceSelectionBoundary' | 'drawMarchingAnts'> & {
  selectionBoundary: (...args: Parameters<typeof SelectionOutline.selectionBoundary>) => SelectionOutline.SelectionBoundary | null;
};

const emptyOutline: Outline = {
  advanceSelectionBoundary: () => false,
  drawMarchingAnts: () => undefined,
  selectionBoundary: () => null,
};
let loaded: Outline | null = null;
let inflight: Promise<Outline> | null = null;

function loadSelectionOutline(): Promise<Outline> {
  if (loaded) {
    return Promise.resolve(loaded);
  }
  if (!inflight) {
    inflight = import('./selectionOutline').then((module) => {
      loaded = module;
      inflight = null;
      return module;
    }, (error) => {
      inflight = null;
      throw error;
    });
  }
  return inflight;
}

/** Warms the selection outline chunk when a selection tool is armed so pointer-up paints ants immediately. */
export function preloadSelectionOutline(): Promise<void> {
  return loadSelectionOutline().then(() => undefined, () => undefined);
}

/** Loading never enters the animation loop; arrival restarts it with synchronous painters. */
export function useSelectionOutline(needed: boolean): { outline: Outline; loading: boolean; failed: boolean; retry: () => void } {
  const [outline, setOutline] = useState(loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const resolved = outline ?? loaded;
  useEffect(() => {
    if (!needed) return;
    if (loaded) {
      if (!outline) setOutline(loaded);
      return;
    }
    let active = true;
    setFailed(false);
    void loadSelectionOutline().then((module) => {
      if (active) setOutline(module);
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt, needed, outline]);
  return { outline: resolved ?? emptyOutline, loading: needed && !resolved && !failed, failed, retry };
}
