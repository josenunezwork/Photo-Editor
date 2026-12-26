import { useEffect, type MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { useHistoryBrushStore } from '@/state/historyBrushStore';

const refuse = (refusal: string | null) => { useHistoryBrushStore.setState({ refusal }); };

/**
 * Reads what the History Brush brings back as soon as the tool is picked, so that the first press finds it. The reader
 * is stored after the install (`menu-rare-history-brush`), so before that and offline it can be missing.
 */
export function useHistoryBrushPixels(activeTool: string, compositorRef: MutableRefObject<Compositor | null>): void {
  useEffect(() => {
    if (activeTool !== 'historyBrush') return undefined;
    let putAway = false;
    let stop = () => { refuse(null); };
    refuse('Getting the brush ready');
    void import('./historyBrushPixels').then(({ keepHistoryBrushPixels }) => {
      if (!putAway) stop = keepHistoryBrushPixels(compositorRef);
    }, () => {
      if (!putAway) refuse('This brush did not load. Check your connection, then pick it again');
    });
    return () => {
      putAway = true;
      stop();
    };
  }, [activeTool, compositorRef]);
}
