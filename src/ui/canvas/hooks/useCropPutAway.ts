import { useLayoutEffect, useRef, type MutableRefObject } from 'react';

import type { Document } from '@/model/Document';
import type { EditorState } from '@/state/editorStore';
import { TOOL_CANVAS } from '@/ui/canvas/toolCanvas';

import type { CanvasInteraction, RectInteraction } from './interactionTypes';
import { cropFrameAtRest } from './useCropPreviewEntry';

/** Photos whose crop box waits; an edit makes another object, which the box no longer fits. */
const photosWithCropPutAway = new WeakSet<Document>();

export function cropIsPutAway(photo: Document): boolean {
  return photosWithCropPutAway.has(photo);
}

/**
 * Puts an open crop box away when another tool is picked or another photo takes the canvas, so neither ever stands
 * under a box Enter would still apply. The box is back, angle and all, on returning to Crop on that photo, as long as
 * the photo has not changed meanwhile. It replaces the fresh frame useCropPreviewEntry starts in the same commit, so
 * only the box is ever painted.
 */
export function useCropPutAway({ activeTool, containerRef, document, interactionRef, setInteraction }: {
  activeTool: EditorState['activeTool'];
  containerRef: MutableRefObject<HTMLElement | null>;
  document: Document | null;
  interactionRef: MutableRefObject<CanvasInteraction>;
  setInteraction: (next: CanvasInteraction) => void;
}): void {
  /** One box per photo id. Held weakly, so a closed photo is not kept alive; any edit makes another object, which the box no longer fits. */
  const keptRef = useRef(new Map<string, { crop: RectInteraction; photo: WeakRef<Document> }>());
  /** The photo and the box of the last paint; `document` has already moved on when a change of photo is noticed. */
  const paintedRef = useRef<{ photo: Document | null; open: CanvasInteraction }>({ photo: document, open: null });

  useLayoutEffect(() => {
    const open = interactionRef.current;
    const painted = paintedRef.current;
    const photoChanged = painted.photo?.id !== document?.id;
    const photo = photoChanged ? painted.photo : document;
    // The new photo may already have its own fresh frame, which is not the old photo's box.
    const leaves = photoChanged ? open === painted.open || !cropFrameAtRest(open)
      : activeTool !== 'crop' && !TOOL_CANVAS[activeTool].onlyMovesView;
    if (open?.type === 'crop' && photo && leaves) {
      const held = open.drag ?? open.horizon ?? open.turn;
      if (held && containerRef.current?.hasPointerCapture(held.pointerId)) containerRef.current.releasePointerCapture(held.pointerId);
      // A frame nobody touched is not worth keeping: Crop starts a new one.
      if (!open.applying && !cropFrameAtRest(open, photo)) {
        keptRef.current.set(photo.id, {
          crop: { ...open, drag: undefined, drawHorizon: false, horizon: undefined, turn: undefined },
          photo: new WeakRef(photo),
        });
        photosWithCropPutAway.add(photo);
      }
      interactionRef.current = null;
      setInteraction(null);
    }
    paintedRef.current = { photo: document, open: interactionRef.current };
  });

  useLayoutEffect(() => {
    if (activeTool !== 'crop' || !document) return;
    const kept = keptRef.current.get(document.id);
    keptRef.current.delete(document.id);
    photosWithCropPutAway.delete(document);
    if (kept?.photo.deref() !== document) return;
    if (interactionRef.current !== null && !cropFrameAtRest(interactionRef.current)) return;
    interactionRef.current = kept.crop;
    setInteraction(kept.crop);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Runs when the tool or the photo changes; an edit to the photo is judged on the way back.
  }, [activeTool, document?.id]);
}
