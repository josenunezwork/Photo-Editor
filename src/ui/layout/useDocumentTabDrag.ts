import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

import { useDocumentTabsStore } from '@/state/documentTabsStore';

/** A press that travels less than this is still a click. */
const DRAG_START_PX = 5;
/** How near an end of the strip a held tab must be for the row to scroll under it. */
const EDGE_PX = 36;
const EDGE_STEP_PX = 8;

export interface DocumentTabDrag {
  readonly tabId: string;
  /** The tab the line is drawn before; null draws it after the last one. */
  readonly beforeId: string | null;
}

/** Which tab a drop at `x` would land before; null means at the end. */
function dropTarget(row: HTMLElement, x: number): string | null {
  for (const seat of row.querySelectorAll<HTMLElement>('[data-document-tab]')) {
    const box = seat.getBoundingClientRect();
    if (x < box.left + box.width / 2) return seat.dataset.documentTab ?? null;
  }
  return null;
}

/**
 * Dragging a document tab along the strip. Nothing moves until the drop: the held tab dims and a line shows where it
 * will land, as a layer row does. Touch keeps its swipe, which scrolls the strip.
 */
export function useDocumentTabDrag(viewportRef: RefObject<HTMLElement | null>, rowRef: RefObject<HTMLElement | null>) {
  const [drag, setDrag] = useState<DocumentTabDrag | null>(null);
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const onPointerDown = useCallback((tabId: string, event: ReactPointerEvent<HTMLElement>) => {
    dragged.current = false;
    if (event.button !== 0 || event.pointerType === 'touch' || (event.target as Element).closest('[data-tab-no-drag]')) return;
    stop.current?.();
    const { clientX: startX, pointerId } = event;
    let x = startX;
    let beforeId: string | null = null;
    let frame = 0;
    const show = () => {
      if (!rowRef.current) return;
      beforeId = dropTarget(rowRef.current, x);
      setDrag((now) => (now?.tabId === tabId && now.beforeId === beforeId ? now : { tabId, beforeId }));
    };
    const scrollAtEdge = () => {
      const viewport = viewportRef.current;
      if (viewport) {
        const box = viewport.getBoundingClientRect();
        const step = x < box.left + EDGE_PX ? -EDGE_STEP_PX : x > box.right - EDGE_PX ? EDGE_STEP_PX : 0;
        if (step) {
          viewport.scrollLeft += step;
          show();
        }
      }
      frame = requestAnimationFrame(scrollAtEdge);
    };
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      x = next.clientX;
      if (!dragged.current) {
        if (Math.abs(x - startX) < DRAG_START_PX) return;
        dragged.current = true;
        frame = requestAnimationFrame(scrollAtEdge);
      }
      show();
    };
    const finish = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', finish);
      window.removeEventListener('keydown', cancel, true);
      stop.current = null;
      setDrag(null);
    };
    const drop = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      finish();
      if (dragged.current) useDocumentTabsStore.getState().moveBefore(tabId, beforeId);
    };
    const cancel = (key: KeyboardEvent) => {
      if (key.key !== 'Escape' || !dragged.current) return;
      // The Escape ends the drag and nothing else: the canvas would cancel a crop with it.
      key.preventDefault();
      key.stopPropagation();
      finish();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', finish);
    window.addEventListener('keydown', cancel, true);
    stop.current = finish;
  }, [rowRef, viewportRef]);

  /** The browser still sends a click after a drag that ends on the tab it began on; that one opens nothing. A key press clicks with no count. */
  const swallowsClick = useCallback((clickCount: number) => {
    const was = dragged.current && clickCount > 0;
    dragged.current = false;
    return was;
  }, []);

  return { drag, onPointerDown, swallowsClick };
}
