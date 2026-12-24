import { useCallback, useEffect, useRef, useState } from 'react';

import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const OFFER_MS = 8000;

/** Layers one press or one swipe has just hidden, and the row the hand was on. */
export interface LayerHideOffer {
  readonly documentId: string;
  readonly ids: readonly string[];
  readonly rowId: string;
}

/**
 * Offers to show again exactly what the last hide took away. An eye adds no History step, so Undo would reach past
 * it to an edit, and a second press on one eye of several shows layers that were already hidden before.
 */
export function useLayerHideUndo(document: Document | null) {
  const [offer, setOffer] = useState<LayerHideOffer | null>(null);
  const timerRef = useRef<number>();

  const holdOffer = useCallback((held: boolean) => {
    window.clearTimeout(timerRef.current);
    if (!held) timerRef.current = window.setTimeout(() => setOffer(null), OFFER_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  /** Runs a visibility change and offers the way back for whatever it hid. */
  const offerAfter = useCallback((rowId: string, change: () => void) => {
    const before = useEditorStore.getState().document;
    change();
    const after = useEditorStore.getState().document;
    const shownBefore = new Set(before?.layers.filter((layer) => layer.visible).map((layer) => layer.id));
    const ids = after && after.id === before?.id
      ? after.layers.filter((layer) => !layer.visible && shownBefore.has(layer.id)).map((layer) => layer.id) : [];
    setOffer(after && ids.length > 0 ? { documentId: after.id, ids, rowId } : null);
    holdOffer(false);
  }, [holdOffer]);

  const dropOffer = useCallback(() => setOffer(null), []);

  const hidden = new Set(document?.layers.filter((layer) => !layer.visible).map((layer) => layer.id));
  const standing = offer && offer.documentId === document?.id && offer.ids.every((id) => hidden.has(id)) ? offer : null;
  return { dropOffer, hideOffer: standing, holdOffer, offerAfter };
}
