import { useSyncExternalStore } from 'react';

/**
 * Caps Lock asks for the precise cursor: a fine crosshair in place of a brush ring or a tool's picture.
 *
 * The lock is read off every key and pointer event rather than counted from presses of its key: it may already be on
 * when the editor opens or gets focus back, and a Mac sends one event per press, not a down and an up.
 */
const LOCK_EVENTS = ['keydown', 'keyup', 'pointermove', 'pointerdown'] as const;
const listeners = new Set<() => void>();
let precise = false;

function readLock(event: Event): void {
  // Password managers dispatch plain Events named keydown.
  if (!(event instanceof KeyboardEvent || event instanceof MouseEvent)) return;
  const next = event.getModifierState('CapsLock');
  if (next === precise) return;
  precise = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) for (const name of LOCK_EVENTS) globalThis.addEventListener(name, readLock, { capture: true, passive: true });
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) for (const name of LOCK_EVENTS) globalThis.removeEventListener(name, readLock, { capture: true });
  };
}

/** For a paint loop, which reads it each frame. Live only while something holds `usePreciseCursor`. */
export const preciseCursorOn = (): boolean => precise;

export function usePreciseCursor(): boolean {
  return useSyncExternalStore(subscribe, preciseCursorOn);
}
