import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

/** The rows a press on an eye or a lock has been dragged across, and the state they will all take. */
export interface LayerColumnSwipe {
  readonly column: 'eye' | 'lock';
  /** The row level with the pointer, where the hand is. */
  readonly endId: string;
  readonly ids: readonly string[];
  /** Shown, or locked. */
  readonly on: boolean;
}

/** Every row from the one pressed to the one level with the pointer, so a fast drag cannot skip any. */
function rowsBetween(list: HTMLElement, startId: string, y: number): { endId: string; ids: string[] } {
  const rows = [...list.querySelectorAll<HTMLElement>('[data-layer-id]')];
  const start = rows.findIndex((row) => row.dataset.layerId === startId);
  if (start < 0) return { endId: startId, ids: [] };
  let end = start;
  rows.forEach((row, index) => {
    const { bottom, top } = row.getBoundingClientRect();
    if ((index > start && y >= top) || (index < start && index < end && y < bottom)) end = index;
  });
  const ids = rows.slice(Math.min(start, end), Math.max(start, end) + 1).map((row) => row.dataset.layerId ?? '');
  return { endId: rows[end]!.dataset.layerId ?? startId, ids };
}

/**
 * Press an eye or a lock and drag along the column to give every row passed the same state. Rows preview it; releasing
 * commits it as one change. A press that stays on its row is left to the button's own click. Escape drops the swipe.
 */
export function useLayerColumnSwipe(listRef: RefObject<HTMLElement>, commit: (swipe: LayerColumnSwipe) => void) {
  const [swipe, setSwipe] = useState<LayerColumnSwipe | null>(null);
  const endRef = useRef<(() => void) | null>(null);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(() => () => endRef.current?.(), []);

  const start = useCallback((column: LayerColumnSwipe['column'], layerId: string, on: boolean, event: ReactPointerEvent<HTMLElement>) => {
    endRef.current?.();
    // A finger on the list scrolls it.
    if (event.button !== 0 || event.pointerType === 'touch' || event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return;
    const { pointerId } = event;
    let ids: readonly string[] = [layerId], endId = layerId;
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
      if (passed.ids.length === ids.length && passed.ids.every((id, index) => id === ids[index])) return;
      ({ endId, ids } = passed);
      setSwipe(ids.length > 1 ? { column, endId, ids, on } : null);
    };
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      end();
      if (ids.length > 1) commitRef.current({ column, endId, ids, on });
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

  /** Rows are draggable; while an eye or a lock is held, the press belongs to the swipe. */
  const holding = useCallback(() => endRef.current !== null, []);
  return { columnSwipe: swipe, startColumnSwipe: start, columnSwipeHolding: holding };
}
