import { useSyncExternalStore } from 'react';

import { useEditorStore } from '@/state/editorStore';

/** Whether Change Words in Photo has the canvas, and whether its box is there yet. The menu and mount read it; the overlay loads lazily. */
export type ChangeWordsPhase = 'closed' | 'picking' | 'editing';

let phase: ChangeWordsPhase = 'closed';
const listeners = new Set<() => void>();

function publish(next: ChangeWordsPhase): void {
  if (phase === next) return;
  phase = next;
  for (const listener of [...listeners]) listener();
}

export function openChangeWords(): void {
  const state = useEditorStore.getState();
  if (!state.document) return;
  if (state.quickMaskActive) state.toggleQuickMask();
  publish('picking');
}

export const closeChangeWords = (): void => publish('closed');

/** Called by the open overlay when it finds the words, and when the person picks again. */
export function setChangeWordsFound(found: boolean): void {
  if (phase !== 'closed') publish(found ? 'editing' : 'picking');
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useChangeWordsPhase = (): ChangeWordsPhase => useSyncExternalStore(subscribe, () => phase);

export const useChangeWordsOpen = (): boolean => useSyncExternalStore(subscribe, () => phase !== 'closed');
