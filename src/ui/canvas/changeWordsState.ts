import { useSyncExternalStore } from 'react';

import { useEditorStore } from '@/state/editorStore';

/** Whether Change Words in Photo has the canvas. The menu and mount read it; the overlay loads lazily. */
let open = false;
const listeners = new Set<() => void>();

function publish(next: boolean): void {
  if (open === next) return;
  open = next;
  for (const listener of [...listeners]) listener();
}

export function openChangeWords(): void {
  const state = useEditorStore.getState();
  if (!state.document) return;
  if (state.quickMaskActive) state.toggleQuickMask();
  publish(true);
}

export const closeChangeWords = (): void => publish(false);

export function useChangeWordsOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => open,
  );
}
