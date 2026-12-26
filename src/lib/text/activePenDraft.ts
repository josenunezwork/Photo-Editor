import { useSyncExternalStore } from 'react';
import type { VectorPath } from '@/model/VectorContent';

/**
 * The Pen path currently being drawn on the canvas, once it has at least two points, so the options row can offer
 * "Put Text on This Path" before the person presses Enter. Held outside `CanvasView` so neither `CanvasView` nor
 * `useCanvasInteraction` has to grow.
 */
export interface ActivePenDraft {
  readonly key: object;
  readonly closed: boolean;
  /** Turns the unfinished draft into its document-space path and clears the draft from the canvas. */
  readonly take: () => VectorPath | null;
}

let current: ActivePenDraft | null = null;
const listeners = new Set<() => void>();

export function publishActivePenDraft(next: ActivePenDraft | null): void {
  if (current === next || (current && next && current.key === next.key && current.closed === next.closed)) return;
  current = next;
  for (const listener of [...listeners]) listener();
}

export function getActivePenDraft(): ActivePenDraft | null {
  return current;
}

export function useActivePenDraft(): ActivePenDraft | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    () => current,
    () => null,
  );
}
