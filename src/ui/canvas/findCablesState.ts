import { useSyncExternalStore } from 'react';

import type { CableSearch } from '@/lib/cables/types';
import { useEditorStore } from '@/state/editorStore';
import { getActiveFindOverlay, setActiveFindOverlay, subscribeFindOverlay } from './findSpecksState';

/** Pre-computed search handed in from Ask so opening Find Cables skips searching twice. */
export interface InitialCableSearch {
  readonly documentId: string;
  readonly layerId: string;
  readonly search: CableSearch;
}

type CableProbe = (signal: AbortSignal) => Promise<{ readonly count: number } | null>;

/** Pending search payload and removal outcome for Find Cables and Wires; active state lives in `findSpecksState` for mutual exclusion. */
let pendingInitial: InitialCableSearch | null = null;
let lastRemovedCount: number | null = null;
let activeProbe: CableProbe | null = null;

/** Opens Find Cables and Wires on the active photo. Quick Mask and Find Specks leave first so nothing covers the lines. */
export function openFindCables(initial?: InitialCableSearch): void {
  const state = useEditorStore.getState();
  if (!state.document) return;
  if (state.quickMaskActive) state.toggleQuickMask();
  pendingInitial = initial ?? null;
  lastRemovedCount = null;
  setActiveFindOverlay('cables');
}

export function closeFindCables(removedCount?: number): void {
  pendingInitial = null;
  lastRemovedCount = typeof removedCount === 'number' && removedCount > 0 ? removedCount : null;
  if (getActiveFindOverlay() === 'cables') setActiveFindOverlay('none');
}

export function takeInitialCableSearch(): InitialCableSearch | null {
  const value = pendingInitial;
  pendingInitial = null;
  return value;
}

/** Consumes the number of cables removed when Find Cables just closed by committing (or null on Cancel). */
export function takeLastRemovedCablesCount(): number | null {
  const value = lastRemovedCount;
  lastRemovedCount = null;
  return value;
}

export function useFindCablesOpen(): boolean {
  return useSyncExternalStore(subscribeFindOverlay, () => getActiveFindOverlay() === 'cables');
}

/** Registers the live canvas probe used by Ask to check whether cables exist before opening the overlay. */
export function registerCableProbe(probe: CableProbe | null): () => void {
  activeProbe = probe;
  return () => {
    if (activeProbe === probe) activeProbe = null;
  };
}

/** True when the live canvas host has registered its cable probe. */
export function hasCableProbe(): boolean {
  return activeProbe !== null;
}

/**
 * Checks the open photo for cables and wires in a worker; if at least one is found at default certainty,
 * opens Find Cables and Wires immediately with those lines loaded and returns the count. Returns 0 when none are found.
 */
export async function openFindCablesIfFound(signal: AbortSignal): Promise<number> {
  if (!activeProbe || signal.aborted) return 0;
  try {
    const result = await activeProbe(signal);
    return result?.count ?? 0;
  } catch {
    return 0;
  }
}
