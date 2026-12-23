import { useEffect, useRef, type MutableRefObject } from 'react';

import type { ToolId } from '@/model/toolRegistry';

import type { CanvasInteraction, PenInteraction } from './interactionTypes';

/** The Pen, and the tools that only move the view: an unfinished path stays up under them, as an open crop does. */
export const SHOWS_PEN_PATH: ReadonlySet<ToolId> = new Set(['pen', 'hand', 'zoom']);

/**
 * Puts an unfinished Pen path away when another tool or photo takes the canvas, and brings it back when the Pen
 * returns to the photo it was drawn on. The anchor array is handed back unchanged: Undo and Redo know each point
 * by its anchor object, so a copy would lose their place.
 */
export function usePenPutAway({ activeTool, containerRef, documentId, interactionRef, setInteraction }: {
  activeTool: ToolId;
  containerRef: MutableRefObject<HTMLElement | null>;
  documentId: string | null;
  interactionRef: MutableRefObject<CanvasInteraction>;
  setInteraction: (next: CanvasInteraction) => void;
}): void {
  const keptRef = useRef(new Map<string, PenInteraction>());
  /** The photo the live path was drawn on; `documentId` has already moved on when a switch is noticed. */
  const drawnOnRef = useRef(documentId);

  useEffect(() => {
    const drawnOn = drawnOnRef.current;
    drawnOnRef.current = documentId;
    const open = interactionRef.current;
    if (open?.type === 'pen') {
      if (drawnOn === documentId && SHOWS_PEN_PATH.has(activeTool)) return;
      if (open.drag && containerRef.current?.hasPointerCapture(open.drag.pointerId)) containerRef.current.releasePointerCapture(open.drag.pointerId);
      if (drawnOn) keptRef.current.set(drawnOn, { ...open, cursor: null, drag: undefined });
      interactionRef.current = null;
      setInteraction(null);
    }
    if (activeTool !== 'pen' || !documentId) return;
    const kept = keptRef.current.get(documentId);
    if (!kept) return;
    keptRef.current.delete(documentId);
    interactionRef.current = kept;
    setInteraction(kept);
  }, [activeTool, containerRef, documentId, interactionRef, setInteraction]);
}
