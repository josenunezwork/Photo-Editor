import { useEffect, useRef, type MutableRefObject } from 'react';

import type { Document } from '@/model/Document';
import type { EditorState } from '@/state/editorStore';

import type { CanvasInteraction, RectInteraction } from './interactionTypes';

/** The tools that only move the view: an open crop stays up under them. */
const KEEPS_CROP: ReadonlySet<EditorState['activeTool']> = new Set(['crop', 'hand', 'zoom']);

/**
 * Puts an open crop box away when another tool is picked, so that tool never works under a box Enter would still
 * apply. The box is back, angle and all, on returning to Crop, as long as the photo has not changed meanwhile.
 */
export function useCropPutAway({ activeTool, containerRef, document, interactionRef, setInteraction }: {
  activeTool: EditorState['activeTool'];
  containerRef: MutableRefObject<HTMLElement | null>;
  document: Document | null;
  interactionRef: MutableRefObject<CanvasInteraction>;
  setInteraction: (next: CanvasInteraction) => void;
}): void {
  const keptRef = useRef<{ crop: RectInteraction; document: Document } | null>(null);

  useEffect(() => {
    const open = interactionRef.current;
    if (!KEEPS_CROP.has(activeTool)) {
      if (open?.type !== 'crop' || !document) return;
      const held = open.drag ?? open.horizon ?? open.turn;
      if (held && containerRef.current?.hasPointerCapture(held.pointerId)) containerRef.current.releasePointerCapture(held.pointerId);
      keptRef.current = {
        crop: { ...open, drag: undefined, drawHorizon: false, horizon: undefined, turn: undefined },
        document,
      };
      interactionRef.current = null;
      setInteraction(null);
      return;
    }
    if (activeTool !== 'crop') return;
    const kept = keptRef.current;
    keptRef.current = null;
    if (!kept || kept.document !== document || open !== null) return;
    interactionRef.current = kept.crop;
    setInteraction(kept.crop);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Runs when the tool changes; an edit to the photo is judged on the way back.
  }, [activeTool]);
}
