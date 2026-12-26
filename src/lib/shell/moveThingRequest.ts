import { useSyncExternalStore } from 'react';

import { useEditorStore } from '@/state/editorStore';

/** Whether Edit ▸ Move a Thing has the canvas. Menus and the lazy mount read this; everything else loads on demand. */
let open = false;
const listeners = new Set<() => void>();

function publish(next: boolean): void {
  if (open === next) return;
  open = next;
  for (const listener of [...listeners]) listener();
}

/** Opens Move a Thing on the current photo. Leaves Quick Mask first so its tint never hides the picked edge. */
export function openMoveThing(): void {
  const state = useEditorStore.getState();
  if (!state.document || state.hubOpen) return;
  if (state.quickMaskActive) state.toggleQuickMask();
  publish(true);
}

export const closeMoveThing = (): void => publish(false);

export const isMoveThingOpen = (): boolean => open;

export function useMoveThingOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    () => open,
  );
}
