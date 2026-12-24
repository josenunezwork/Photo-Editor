import { useSyncExternalStore } from 'react';

import type { SelectionCombineMode } from '@/model/Selection';

/**
 * The combine mode a press on the photo would use right now, when Shift, Alt or the shape being drawn
 * overrides the options bar's stored mode; null otherwise. The canvas publishes it from the same rule
 * that picks its cursor, and the options bar shows it. Display only: the stored mode never changes.
 */
let held: SelectionCombineMode | null = null;
const listeners = new Set<() => void>();

export function publishHeldCombineMode(next: SelectionCombineMode | null): void {
  if (held === next) return;
  held = next;
  for (const listener of [...listeners]) listener();
}

export function subscribeHeldCombineMode(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** For the canvas painters, which run outside React. */
export const readHeldCombineMode = () => held;

export function useHeldCombineMode(): SelectionCombineMode | null {
  return useSyncExternalStore(subscribeHeldCombineMode, readHeldCombineMode, readHeldCombineMode);
}
