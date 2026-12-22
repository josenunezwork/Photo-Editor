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

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const heldCombineMode = () => held;

export function useHeldCombineMode(): SelectionCombineMode | null {
  return useSyncExternalStore(subscribe, heldCombineMode, heldCombineMode);
}
