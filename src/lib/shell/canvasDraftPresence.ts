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
const listeners = new Set<() => void>();

export function publishCanvasDraftPresence(next: boolean): void {
  if (present === next) {
    return;
  }

  present = next;

  for (const listener of [...listeners]) {
    listener();
  }
}

export function canvasDraftPresent(): boolean {
  return present;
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
