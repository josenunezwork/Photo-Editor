import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

/** The rows an eye press has been dragged across, and the visibility they will all take. */
export interface LayerEyeSwipe {
  readonly ids: readonly string[];
  readonly visible: boolean;
}

/** Every row from the one pressed to the one level with the pointer, so a fast drag cannot skip any. */
function rowsBetween(list: HTMLElement, startId: string, y: number): string[] {
  const rows = [...list.querySelectorAll<HTMLElement>('[data-layer-id]')];
  const start = rows.findIndex((row) => row.dataset.layerId === startId);
  if (start < 0) return [];
  let end = start;
  rows.forEach((row, index) => {
    const { bottom, top } = row.getBoundingClientRect();
    if ((index > start && y >= top) || (index < start && index < end && y < bottom)) end = index;
  });
  return rows.slice(Math.min(start, end), Math.max(start, end) + 1).map((row) => row.dataset.layerId ?? '');
}

/**
 * Press an eye and drag along the column to show or hide every row passed. Rows preview it; releasing commits one
 * History step. A press that stays on its row is left to the eye's own click. Escape drops the swipe.
 */
export function useLayerEyeSwipe(listRef: RefObject<HTMLElement>, commit: (swipe: LayerEyeSwipe) => void) {
  const [swipe, setSwipe] = useState<LayerEyeSwipe | null>(null);
  const endRef = useRef<(() => void) | null>(null);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(() => () => endRef.current?.(), []);

  const start = useCallback((layerId: string, visible: boolean, event: ReactPointerEvent<HTMLElement>) => {
    endRef.current?.();
    // A finger on the list scrolls it.
    if (event.button !== 0 || event.pointerType === 'touch' || event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return;
    const { pointerId } = event;
    let ids: readonly string[] = [layerId];
    const end = () => {
      endRef.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', end);
      window.removeEventListener('keydown', key, true);
      setSwipe(null);
    };
    const move = (next: PointerEvent) => {
      const list = listRef.current;
      if (next.pointerId !== pointerId || !list) return;
      const passed = rowsBetween(list, layerId, next.clientY);
      if (passed.length === ids.length && passed.every((id, index) => id === ids[index])) return;
      ids = passed;
      setSwipe(ids.length > 1 ? { ids, visible } : null);
    };
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      end();
      if (ids.length > 1) commitRef.current({ ids, visible });
    };
    const key = (next: KeyboardEvent) => {
      if (next.key !== 'Escape') return;
      next.preventDefault();
      next.stopPropagation();
      end();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', end);
    window.addEventListener('keydown', key, true);
    endRef.current = end;
  }, [listRef]);

  /** Rows are draggable; while an eye is held, the press belongs to the swipe. */
  const holding = useCallback(() => endRef.current !== null, []);
  return { eyeSwipe: swipe, startEyeSwipe: start, eyeSwipeHolding: holding };
}
