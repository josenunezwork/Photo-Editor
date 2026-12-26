import { useSyncExternalStore } from 'react';

import { useEditorStore } from '@/state/editorStore';

export type ActiveFindOverlay = 'none' | 'specks' | 'cables';

/** Single mutually exclusive state for Find Specks and Find Cables so opening one cleanly closes the other. */
let active: ActiveFindOverlay = 'none';
const listeners = new Set<() => void>();

export function setActiveFindOverlay(next: ActiveFindOverlay): void {
  if (active === next) return;
  active = next;
  for (const listener of [...listeners]) listener();
}

export function getActiveFindOverlay(): ActiveFindOverlay {
  return active;
}

export function subscribeFindOverlay(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A Quick Mask tint would hide the marks being looked for, so Quick Mask is left first. */
export function openFindSpecks(): void {
  const state = useEditorStore.getState();
  if (!state.document) return;
  if (state.quickMaskActive) state.toggleQuickMask();
  setActiveFindOverlay('specks');
}

export function closeFindSpecks(): void {
  if (active === 'specks') setActiveFindOverlay('none');
}

export function useFindSpecksOpen(): boolean {
  return useSyncExternalStore(subscribeFindOverlay, () => active === 'specks');
}

export function useAnyFindOverlayOpen(): boolean {
  return useSyncExternalStore(subscribeFindOverlay, () => active !== 'none');
}
