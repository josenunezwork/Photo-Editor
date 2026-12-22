import { useSyncExternalStore } from 'react';

import { useEditorStore } from '@/state/editorStore';

/** Whether Select ▸ Transform Selection has the canvas. The canvas reads it; the box itself is in the lazy overlay. */
let open = false;
const listeners = new Set<() => void>();

function publish(next: boolean): void {
  if (open === next) return;
  open = next;
  for (const listener of [...listeners]) listener();
}

/** Needs a selection with something in it. A tint would hide the outline being shaped, so Quick Mask is left first. */
export function openTransformSelection(): void {
  const state = useEditorStore.getState();
  if (!state.document?.selection?.bounds) return;
  if (state.quickMaskActive) state.toggleQuickMask();
  publish(true);
}

export const closeTransformSelection = (): void => publish(false);

export function useTransformSelectionOpen(): boolean {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => open);
}
