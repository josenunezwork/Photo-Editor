import { useSyncExternalStore } from 'react';

/**
 * Holds the photo's last presented frame on screen while a Keep settles.
 *
 * A Keep releases its draft preview before it renders and proves the full-size
 * result, which takes seconds on a large photo. Without a hold the canvas
 * presents the photo as it was for that time, and the edit looks undone until
 * the kept frame lands. While any hold is open the canvas skips presenting
 * (nothing is rendered or read back; the browser keeps the last frame it
 * composited), counts as showing a draft, and refuses presses on the photo.
 * The first frame after the last release is the kept photo, or the photo as it
 * was when the Keep did not land.
 *
 * Display only: a hold grants nothing and blocks no Keep work. Each hold ends on
 * its own after HOLD_LIMIT_MS so a lost release can never freeze the canvas.
 */
export const CANVAS_PRESENTATION_HOLD_LIMIT_MS = 30_000;

let holds = 0;
const listeners = new Set<() => void>();
const afterHold = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/** Opens one hold; the returned release is idempotent. */
export function holdCanvasPresentation(): () => void {
  holds += 1;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    clearTimeout(timer);
    holds -= 1;
    if (holds === 0) {
      const deferred = [...afterHold];
      afterHold.clear();
      for (const apply of deferred) apply();
    }
    notify();
  };
  const timer = setTimeout(release, CANVAS_PRESENTATION_HOLD_LIMIT_MS);
  if (holds === 1) notify();
  return release;
}

export function canvasPresentationHeld(): boolean {
  return holds > 0;
}

export function subscribeCanvasPresentationHold(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCanvasPresentationHeld(): boolean {
  return useSyncExternalStore(subscribeCanvasPresentationHold, canvasPresentationHeld, canvasPresentationHeld);
}

/**
 * Runs `apply` now, or once the last hold ends. For canvas resizes: setting a canvas's size clears its pixels, and a
 * held canvas presents nothing, so a window resize during a Keep left the canvas blank until the Keep settled.
 * Deferred, the browser keeps compositing the held frame at its old size. The same function queued twice runs once.
 */
export function whenCanvasPresentationFree(apply: () => void): void {
  if (holds > 0) afterHold.add(apply);
  else apply();
}
