import { useRef, type PointerEvent, type RefObject } from 'react';

/** Shares Cull's captured-pointer pan and click suppression with scroll-based photo inspectors. */
export function useScrollViewportPan(viewportRef: RefObject<HTMLElement>, enabled: boolean, onPan?: () => void) {
  const suppressClickRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number; startX: number; startY: number;
    startScrollLeft: number; startScrollTop: number; moved: boolean;
  } | null>(null);
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!enabled || event.button !== 0) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture?.(event.pointerId); }
    catch { /* Synthetic pointer events have no browser-registered pointer id to capture. */ }
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      startScrollLeft: viewport.scrollLeft, startScrollTop: viewport.scrollTop, moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    const viewport = viewportRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !viewport) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 4) { drag.moved = true; onPan?.(); }
    if (drag.moved) {
      viewport.scrollLeft = drag.startScrollLeft - dx;
      viewport.scrollTop = drag.startScrollTop - dy;
    }
  };
  const onPointerEnd = (event: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    suppressClickRef.current = drag.moved;
    dragRef.current = null;
  };
  return {
    onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd,
    consumeClick: () => { const suppress = suppressClickRef.current; suppressClickRef.current = false; return suppress; },
  };
}
