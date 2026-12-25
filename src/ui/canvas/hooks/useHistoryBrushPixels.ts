import { useEffect, type MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { keepHistoryBrushPixels, loadCanvasEditing } from '@/ui/canvas/lazyCanvasEditing';

/** Reads what the History Brush brings back as soon as the tool is picked, so that the first press finds it. */
export function useHistoryBrushPixels(activeTool: string, compositorRef: MutableRefObject<Compositor | null>): void {
  useEffect(() => {
    if (activeTool !== 'historyBrush') return undefined;
    let stop: (() => void) | null = null;
    let putAway = false;
    // The tool can be picked before a photo is open. A failed load says so when the photo opens.
    void loadCanvasEditing().then(() => { if (!putAway) stop = keepHistoryBrushPixels(compositorRef); }, () => undefined);
    return () => {
      putAway = true;
      stop?.();
    };
  }, [activeTool, compositorRef]);
}
