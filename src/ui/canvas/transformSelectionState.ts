import { useSyncExternalStore } from 'react';

import { publishSelectionOverlayActive } from '@/lib/shell/canvasDraftPresence';
import type { SelectionTransformBox } from '@/lib/selection/transformSelection';
import { useEditorStore } from '@/state/editorStore';

/** Whether Select ▸ Transform Selection has the canvas. The canvas reads it; the box itself is in the lazy overlay. */
let open = false;
let openedAt = null as SelectionTransformBox | null;
const listeners = new Set<() => void>();

function publish(next: boolean): void {
  if (open === next) return;
  open = next;
  publishSelectionOverlayActive('transform-selection', next);
  for (const listener of [...listeners]) listener();
}

/** Needs a selection with something in it. A tint would hide the outline being shaped, so Quick Mask is left first. */
export function openTransformSelection(box: SelectionTransformBox | null = null): void {
  const state = useEditorStore.getState();
  if (!state.document?.selection?.bounds) return;
  if (state.quickMaskActive) state.toggleQuickMask();
  if (!open) openedAt = box;
  publish(true);
}

/** Where Redo puts the box back, or `null` for a box that starts around the outline. */
export const transformSelectionStart = (): SelectionTransformBox | null => openedAt;

export const closeTransformSelection = (): void => publish(false);

export const isTransformSelectionOpen = (): boolean => open;

export function useTransformSelectionOpen(): boolean {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => open);
}
