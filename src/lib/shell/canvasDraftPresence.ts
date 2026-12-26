import { useSyncExternalStore } from 'react';

/**
 * Whether a speculative document — an Ask draft, an engine result, any other
 * caller of the canvas's `previewTransientDocument` — is on the photo right
 * now. The canvas publishes it as its transient preview starts and ends; a
 * surface that must step aside while a draft waits for Keep reads it here
 * instead of importing the surface that made the draft.
 *
 * Presence only: no owner, no lease, no pixels. A reader cannot act on the
 * draft through this, only notice that one is showing.
 */
let present = false;
let passingPreview = false;
let releaseOnClear = false;
const listeners = new Set<() => void>();
const selectionOverlayOwners = new Set<string>();
const selectionOverlayListeners = new Set<() => void>();

export function publishSelectionOverlayActive(owner: string, active: boolean): void {
  const before = selectionOverlayOwners.size > 0;
  if (active) selectionOverlayOwners.add(owner);
  else selectionOverlayOwners.delete(owner);
  if ((selectionOverlayOwners.size > 0) !== before) {
    for (const listener of [...selectionOverlayListeners]) listener();
  }
}

export function selectionOverlayActive(): boolean {
  return selectionOverlayOwners.size > 0;
}

export function useSelectionOverlayActive(): boolean {
  return useSyncExternalStore(
    (listener) => {
      selectionOverlayListeners.add(listener);
      return () => { selectionOverlayListeners.delete(listener); };
    },
    selectionOverlayActive,
    selectionOverlayActive,
  );
}

export function publishCanvasDraftPresence(next: boolean): void {
  if (present === next) {
    return;
  }

  present = next;
  if (!next && releaseOnClear) passingPreview = releaseOnClear = false;
  tellListeners();
}

/**
 * Says that what is on the photo is a hover preview: it waits for no Keep, so nothing should light up or step aside
 * for it. Hold it for as long as the preview shows, and until the canvas has published that it ended.
 */
export function holdPassingPreview(next: boolean): void {
  releaseOnClear = false;
  if (passingPreview === next) return;
  passingPreview = next;
  if (present) tellListeners();
}

/** Lets go of the hold when the canvas says the preview has ended, however long the work that follows it blocks the page. */
export function releasePassingPreviewWhenCleared(): void {
  if (present) releaseOnClear = true;
  else holdPassingPreview(false);
}

function tellListeners(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

export function canvasDraftPresent(): boolean {
  return present && !passingPreview;
}

export function subscribeCanvasDraftPresence(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCanvasDraftPresent(): boolean {
  return useSyncExternalStore(subscribeCanvasDraftPresence, canvasDraftPresent, canvasDraftPresent);
}
