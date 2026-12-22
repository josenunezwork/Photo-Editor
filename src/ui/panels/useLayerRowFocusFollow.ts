import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import type { Document } from '@/model/Document';

/**
 * Keeps the keyboard in the layer list when a command replaces the row it was on: Undo, Merge Down or Ungroup
 * remove that row, and New Layer or Group make another one active. Focus moves only from a row to a row, and
 * only for a layer that left or joined the stack: picking an existing layer on the canvas never moves it.
 */
export function useLayerRowFocusFollow(
  document: Document | null,
  activeLayerId: string | null,
  listRef: RefObject<HTMLDivElement>,
): void {
  const heldLayerIdRef = useRef<string | null>(null);
  const previousRef = useRef<Document | null>(null);

  useEffect(() => {
    const domDocument = globalThis.document;
    const remember = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      const row = target?.closest<HTMLElement>('[data-layer-id]');
      heldLayerIdRef.current = row && listRef.current?.contains(row) && !(target instanceof HTMLInputElement)
        ? row.dataset.layerId ?? null : null;
    };
    // A press elsewhere can leave focus on the page without a focusin, so it ends the claim by itself.
    const release = (event: Event) => {
      if (!(event.target instanceof Node) || !listRef.current?.contains(event.target)) heldLayerIdRef.current = null;
    };
    domDocument.addEventListener('focusin', remember);
    domDocument.addEventListener('pointerdown', release, true);
    return () => {
      domDocument.removeEventListener('focusin', remember);
      domDocument.removeEventListener('pointerdown', release, true);
    };
  }, [listRef]);

  useLayoutEffect(() => {
    const previous = previousRef.current;
    previousRef.current = document;
    const heldLayerId = heldLayerIdRef.current;
    const list = listRef.current;
    if (!document || !previous || previous.id !== document.id || previous.layers === document.layers
      || heldLayerId === null || !list) return;
    const has = (layers: Document['layers'], id: string | null) => layers.some((layer) => layer.id === id);
    const removed = !has(document.layers, heldLayerId);
    const created = has(document.layers, activeLayerId) && !has(previous.layers, activeLayerId);
    if (!removed && !created) return;
    const domDocument = list.ownerDocument;
    const focused = domDocument.activeElement;
    const free = focused === null || focused === domDocument.body;
    if (removed ? !free : !(focused instanceof HTMLElement && focused.matches('[data-layer-id]') && list.contains(focused))) return;
    if (domDocument.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) return;
    list.querySelector<HTMLElement>('[data-layer-id][tabindex="0"]')?.focus();
  }, [activeLayerId, document, listRef]);
}
