import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

import type { PanelColumnId } from '@/lib/shell/panelDock';

/** A press that travels less than this is still a click. */
const DRAG_START_PX = 5;
/** How near an end of a column that scrolls the pointer must be for it to scroll. */
const EDGE_PX = 28;
const EDGE_STEP_PX = 8;

export interface PanelDrag {
  readonly id: PanelColumnId;
  /** Where a drop lands; null where it would change nothing. `line` is its place in the column, in pixels. */
  readonly place: { readonly beside: PanelColumnId; readonly side: 'before' | 'after'; readonly line: number } | null;
}

/** Layout boxes, not what is painted: the panels are stepping aside while this reads them. */
function dropPlace(column: HTMLElement, held: PanelColumnId, clientY: number): PanelDrag['place'] {
  const panels = Array.from(column.querySelectorAll<HTMLElement>(':scope > [data-dock-panel]'));
  const y = clientY - column.getBoundingClientRect().top + column.scrollTop;
  const found = panels.findIndex((panel) => y < panel.offsetTop + panel.offsetHeight / 2);
  const slot = found === -1 ? panels.length : found;
  const from = panels.findIndex((panel) => panel.dataset.dockPanel === held);
  if (from === -1 || slot === from || slot === from + 1) return null;
  const above = panels[slot - 1];
  // Against the panel above wherever there is one: between the two groups, that is the side of the divider it lands on.
  return above
    ? { beside: above.dataset.dockPanel as PanelColumnId, side: 'after', line: above.offsetTop + above.offsetHeight + 1 }
    : { beside: panels[0]!.dataset.dockPanel as PanelColumnId, side: 'before', line: 1 };
}

/**
 * Dragging a panel by its header. Nothing changes until the drop: a plate goes with the pointer, the others step aside
 * and a line shows where the panel will stand, as a layer row's does. Escape puts it back.
 */
export function usePanelDrag(columnRef: RefObject<HTMLElement | null>, plateRef: RefObject<HTMLElement | null>, move: (id: PanelColumnId, beside: PanelColumnId, side: 'before' | 'after') => void) {
  const [drag, setDrag] = useState<PanelDrag | null>(null);
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  const moveRef = useRef(move);
  useEffect(() => { moveRef.current = move; });
  useEffect(() => () => stop.current?.(), []);

  const onPointerDown = useCallback((id: PanelColumnId, event: ReactPointerEvent<HTMLElement>) => {
    dragged.current = false;
    // Touch scrolls the column.
    if (event.button !== 0 || event.pointerType === 'touch') return;
    stop.current?.();
    const { clientY: startY, pointerId } = event;
    const grip = startY - (event.currentTarget.closest('[data-dock-panel]')?.getBoundingClientRect().top ?? startY);
    let y = startY;
    let place: PanelDrag['place'] = null;
    let frame = 0;
    // Read at rest: a panel stepping aside reaches past the end of a column that fits.
    const scrolls = columnRef.current !== null && columnRef.current.scrollHeight > columnRef.current.clientHeight + 1;
    const show = () => {
      const column = columnRef.current;
      if (!column) return;
      place = dropPlace(column, id, y);
      setDrag((now) => (now?.id === id && now.place?.line === place?.line ? now : { id, place }));
    };
    const follow = () => {
      const column = columnRef.current;
      if (column) {
        const box = column.getBoundingClientRect();
        const step = !scrolls ? 0 : y < box.top + EDGE_PX ? -EDGE_STEP_PX : y > box.bottom - EDGE_PX ? EDGE_STEP_PX : 0;
        const was = column.scrollTop;
        if (step) column.scrollTop += step;
        if (column.scrollTop !== was) show();
        const plate = plateRef.current;
        if (plate) plate.style.transform = `translateY(${String(Math.min(box.bottom - 32, Math.max(box.top, y - grip)))}px)`;
      }
      frame = requestAnimationFrame(follow);
    };
    const onMove = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      y = next.clientY;
      if (!dragged.current) {
        if (Math.abs(y - startY) < DRAG_START_PX) return;
        dragged.current = true;
        frame = requestAnimationFrame(follow);
      }
      show();
    };
    const finish = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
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
      if (dragged.current && place) moveRef.current(id, place.beside, place.side);
    };
    const cancel = (key: KeyboardEvent) => {
      if (key.key !== 'Escape' || !dragged.current) return;
      // The Escape ends the drag and nothing else: the canvas would cancel a crop with it.
      key.preventDefault();
      key.stopPropagation();
      finish();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', finish);
    window.addEventListener('keydown', cancel, true);
    stop.current = finish;
  }, [columnRef, plateRef]);

  /** The browser still sends a click after a drag that ends on the header it began on; that one folds nothing. A key press clicks with no count. */
  const swallowsClick = useCallback((clickCount: number) => {
    const was = dragged.current && clickCount > 0;
    dragged.current = false;
    return was;
  }, []);

  return { drag, onPointerDown, swallowsClick };
}
