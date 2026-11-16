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

/** Loading never enters the animation loop; arrival restarts it with synchronous painters. */
export function useSelectionOutline(needed: boolean): { outline: Outline; loading: boolean; failed: boolean; retry: () => void } {
  const [outline, setOutline] = useState(loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    if (!needed || outline) return;
    let active = true;
    setFailed(false);
    void import('./selectionOutline').then((module) => {
      loaded = module;
      if (active) setOutline(module);
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt, needed, outline]);
  return { outline: outline ?? emptyOutline, loading: needed && !outline && !failed, failed, retry };
}
