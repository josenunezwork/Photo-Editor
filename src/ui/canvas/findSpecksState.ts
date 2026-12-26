import { useSyncExternalStore } from 'react';

import { publishSelectionOverlayActive } from '@/lib/shell/canvasDraftPresence';
import { useEditorStore } from '@/state/editorStore';

/** Whether Find Specks has the canvas. The menu, the options row and the canvas read it; the rest is in the lazy overlay. */
let open = false;
const listeners = new Set<() => void>();

function publish(next: boolean): void {
  if (open === next) return;
  open = next;
  publishSelectionOverlayActive('find-specks', next);
  for (const listener of [...listeners]) listener();
}

/** A Quick Mask tint would hide the marks being looked for, so Quick Mask is left first. */
export function openFindSpecks(): void {
  const state = useEditorStore.getState();
  if (!state.document) return;
  if (state.quickMaskActive) state.toggleQuickMask();
  publish(true);
}

export const closeFindSpecks = (): void => publish(false);

export function useFindSpecksOpen(): boolean {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => open);
}
