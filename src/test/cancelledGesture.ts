import { act, fireEvent } from '@testing-library/react';
import { expect } from 'vitest';

import { useEditorStore } from '@/state/editorStore';

/** Leaves one step to redo, so a gesture that writes History (which empties Redo) cannot pass unnoticed. */
export function seedRedoStep(): void {
  const { document } = useEditorStore.getState();
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);
  if (!layer) throw new Error('Expected an active layer');
  act(() => {
    useEditorStore.getState().setLayerName(layer.id, layer.name + ' renamed');
    useEditorStore.getState().undo();
  });
  expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
}

export interface CancelledGesture {
  /** Press and drag, leaving the pointer (or key) down. */
  drag: () => void;
  /** Whether the drag is showing something new. Defaults to the shown document having changed. */
  isLive?: () => boolean;
  /** Keep dragging after Escape, then let go. Neither may bring the edit back. */
  release: () => void;
}

/** Escape where a browser would deliver it: the focused element, or the page when nothing holds focus. */
export function pressEscape(): void {
  fireEvent.keyDown(globalThis.document.activeElement ?? globalThis.document.body, { key: 'Escape' });
}

/**
 * The contract of every live drag: Escape puts back the starting document and leaves History as it was, with no Undo
 * step, no Redo step gained or lost, and no unsaved mark; and the rest of the press changes nothing.
 */
export function expectEscapeLeavesNoTrace({ drag, isLive, release }: CancelledGesture): void {
  const before = useEditorStore.getState();
  const expectUntouched = () => {
    const after = useEditorStore.getState();
    expect(after.document).toBe(before.document);
    expect(after.history.undoStack).toEqual(before.history.undoStack);
    expect(after.history.redoStack).toEqual(before.history.redoStack);
    expect(after.dirty).toBe(before.dirty);
    expect([after.effectDraft, after.opacityDraft]).toEqual([null, null]);
  };
  drag();
  expect(isLive ? isLive() : useEditorStore.getState().document !== before.document, 'the drag previews live').toBe(true);
  pressEscape();
  expectUntouched();
  release();
  expectUntouched();
}
