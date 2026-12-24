import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

import { readPointedLayerRow, setPointedLayerRow } from '@/lib/layer/pointedLayerRow';

/** The first outline waits for the pointer to rest, so crossing the list on the way elsewhere draws nothing. */
const REST_MS = 120;

/** Tells the canvas which row the pointer rests on. Once one is outlined, the next row's outline follows at once. */
export function usePointedLayerRow() {
  const waitRef = useRef<{ layerId: string; timer: number } | null>(null);

  const leaveRow = useCallback(() => {
    window.clearTimeout(waitRef.current?.timer);
    waitRef.current = null;
    setPointedLayerRow(null);
  }, []);
  useEffect(() => leaveRow, [leaveRow]);

  const pointAtRow = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-layer-id]') : null;
    const layerId = row?.dataset.layerId;
    // A held button is a drag or a swipe, and a finger never rests.
    if (!layerId || event.buttons !== 0 || event.pointerType === 'touch') { leaveRow(); return; }
    if (readPointedLayerRow() !== null) { setPointedLayerRow(layerId); return; }
    if (waitRef.current?.layerId === layerId) return;
    window.clearTimeout(waitRef.current?.timer);
    waitRef.current = { layerId, timer: window.setTimeout(() => { waitRef.current = null; setPointedLayerRow(layerId); }, REST_MS) };
  }, [leaveRow]);

  return { leaveRow, pointAtRow };
}
