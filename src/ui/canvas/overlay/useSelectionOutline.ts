import { useEffect, useState } from 'react';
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
export function useSelectionOutline(needed: boolean): { outline: Outline; loading: boolean } {
  const [outline, setOutline] = useState(loaded);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!needed || outline) return;
    let active = true;
    setFailed(false);
    void import('./selectionOutline').then((module) => {
      loaded = module;
      if (active) setOutline(module);
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [needed, outline]);
  return { outline: outline ?? emptyOutline, loading: needed && !outline && !failed };
}
