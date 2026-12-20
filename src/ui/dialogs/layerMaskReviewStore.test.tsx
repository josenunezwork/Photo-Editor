// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { type LayerResourceBridge, registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import type { NotificationAction } from '@/lib/platform/notifications';
import { LAYER_MASK_REVIEW_COPY as COPY } from './layerMaskReviewCopy';
import { LayerMaskReviewDialogHost } from './LayerMaskReviewDialogHost';
import { closeLayerMaskReview, requestLayerMaskReview, useLayerMaskReviewStore } from './layerMaskReviewStore';

function setupDocument(options?: { withEffect?: boolean; clipToBelow?: boolean; locked?: boolean }) {
  const base = createRasterLayer({ id: 'base', name: 'Base', width: 64, height: 64 });
  const target = {
    ...createRasterLayer({
      id: 'target',
      name: 'Subject',
      hasMask: true,
      maskEnabled: true,
      locked: options?.locked,
      clipToBelow: options?.clipToBelow ?? false,
      width: 64,
      height: 64,
    }),
    effects: options?.withEffect
      ? [{ id: 'fx-1', type: 'gaussian-blur' as const, enabled: true, params: { radius: 4 } }]
      : [],
  };
  const doc = createDocument({
    id: 'doc-1',
    name: 'Scene',
    activeLayerId: target.id,
    layers: [base, target],
    width: 64,
    height: 64,
  });
  const bridge = {
    applyMask: vi.fn(),
    copyLayer: vi.fn(),
    copyMask: vi.fn(),
    deleteMask: vi.fn(),
    restoreLayer: vi.fn(),
    restoreMask: vi.fn(),
  } as unknown as LayerResourceBridge;
  useEditorStore.getState().setDocument(doc);
  useEditorStore.getState().setResourceBridge(bridge);
  return { base, target, bridge };
}

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ hubOpen: false, zenMode: false });
});

afterEach(() => {
  cleanup();
  closeLayerMaskReview();
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

describe('layerMaskReviewStore simple vs consequence paths', () => {
  it('applies a simple layer mask immediately with one History entry and an Undo notice', () => {
    const { target, bridge } = setupDocument();
    const showToast = vi.fn();
    render(<LayerMaskReviewDialogHost />);

    requestLayerMaskReview('apply', target.id, undefined, showToast);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(useLayerMaskReviewStore.getState().review).toBeNull();
    expect(bridge.applyMask).toHaveBeenCalledWith(target.id);
    const layerAfter = useEditorStore.getState().document?.layers.find((l) => l.id === target.id);
    expect(layerAfter?.hasMask).toBe(false);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Apply layer mask']);
    expect(showToast).toHaveBeenCalledWith(
      COPY.applied,
      'success',
      expect.objectContaining({ label: COPY.undoAction }),
      undefined,
      expect.objectContaining({ undoCommand: expect.any(WeakRef) }),
    );

    const action = showToast.mock.calls[0]?.[2] as NotificationAction;
    action.run();
    const layerUndone = useEditorStore.getState().document?.layers.find((l) => l.id === target.id);
    expect(layerUndone?.hasMask).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses toast Undo while a later stroke is pending instead of undoing that stroke', () => {
    const { target } = setupDocument();
    const showToast = vi.fn();
    requestLayerMaskReview('apply', target.id, undefined, showToast);
    const action = showToast.mock.calls[0]?.[2] as NotificationAction;
    const flush = vi.fn(() => { useEditorStore.getState().setLayerName('base', 'Stroke'); });
    const unregister = registerPendingRasterCommit(flush);
    try {
      action.run();
    } finally { unregister(); }
    expect(flush).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Apply layer mask']);
    expect(useEditorStore.getState().document?.layers.find((l) => l.id === target.id)?.hasMask).toBe(false);
    expect(useEditorStore.getState().document?.layers.find((l) => l.id === 'base')?.name).toBe('Base');
  });

  it.each([false, true])('refuses locked Apply requests with effects=%s before dispatch or review', (withEffect) => {
    const { target, bridge } = setupDocument({ withEffect, locked: true });
    const showToast = vi.fn();

    requestLayerMaskReview('apply', target.id, undefined, showToast);

    expect(useLayerMaskReviewStore.getState().review).toBeNull();
    expect(bridge.applyMask).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('marks a retired Apply review unavailable when the layer becomes locked', async () => {
    const { target, bridge } = setupDocument({ withEffect: true });
    render(<LayerMaskReviewDialogHost />);
    act(() => requestLayerMaskReview('apply', target.id));
    await screen.findByRole('button', { name: COPY.apply });

    act(() => useEditorStore.getState().setLayerLocked(target.id, true));
    fireEvent.click(screen.getByRole('button', { name: COPY.reviewCurrent }));

    expect(screen.getByText(COPY.unavailable)).toBeTruthy();
    expect(bridge.applyMask).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack.map(command => command.label)).toEqual(['Lock layer']);
  });

  it('deletes a simple layer mask immediately with one History entry and an Undo notice', () => {
    const { target, bridge } = setupDocument();
    const showToast = vi.fn();
    render(<LayerMaskReviewDialogHost />);

    requestLayerMaskReview('delete', target.id, undefined, showToast);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(useLayerMaskReviewStore.getState().review).toBeNull();
    expect(bridge.deleteMask).toHaveBeenCalledWith(target.id);
    const layerAfter = useEditorStore.getState().document?.layers.find((l) => l.id === target.id);
    expect(layerAfter?.hasMask).toBe(false);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Delete layer mask']);
    expect(showToast).toHaveBeenCalledWith(
      COPY.deleted,
      'success',
      expect.objectContaining({ label: COPY.undoAction }),
      undefined,
      expect.objectContaining({ undoCommand: expect.any(WeakRef) }),
    );

    const action = showToast.mock.calls[0]?.[2] as NotificationAction;
    action.run();
    const layerUndone = useEditorStore.getState().document?.layers.find((l) => l.id === target.id);
    expect(layerUndone?.hasMask).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.each(['apply', 'delete'] as const)('keeps the %s Undo notice for a feathered, unlinked mask and Undo restores its settings', (operation) => {
    const { target } = setupDocument();
    const store = useEditorStore.getState();
    store.setDocument({
      ...store.document!,
      layers: store.document!.layers.map((layer) => (layer.id === target.id
        ? { ...layer, maskLinked: false, maskProperties: { feather: 6, inverted: true } }
        : layer)),
    });
    const showToast = vi.fn();

    requestLayerMaskReview(operation, target.id, undefined, showToast);

    const removed = useEditorStore.getState().document?.layers.find((l) => l.id === target.id);
    expect(removed).toMatchObject({ hasMask: false, maskLinked: true, maskProperties: undefined });
    expect(showToast).toHaveBeenCalledWith(operation === 'apply' ? COPY.applied : COPY.deleted, 'success',
      expect.objectContaining({ label: COPY.undoAction }), undefined, expect.anything());
    (showToast.mock.calls[0]?.[2] as NotificationAction).run();
    expect(useEditorStore.getState().document?.layers.find((l) => l.id === target.id))
      .toMatchObject({ hasMask: true, maskLinked: false, maskProperties: { feather: 6, inverted: true } });
  });
  it('opens the review dialog when consequences exist and lists only those consequences', async () => {
    const { target, bridge } = setupDocument({ withEffect: true });
    const showToast = vi.fn();
    render(<LayerMaskReviewDialogHost />);

    act(() => requestLayerMaskReview('apply', target.id, undefined, showToast));

    expect(bridge.applyMask).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog', { name: COPY.applyTitle });
    expect(screen.getByText(COPY.effects(1))).toBeTruthy();
    expect(screen.getByText(COPY.effectsApply)).toBeTruthy();
    expect(screen.queryByText(COPY.effects(0))).toBeNull();
    expect(screen.queryByText(COPY.styles(0))).toBeNull();

    const applyButton = screen.getByRole('button', { name: COPY.apply }) as HTMLButtonElement;
    expect(applyButton.type).toBe('submit');
    expect(document.activeElement).toBe(applyButton);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bridge.applyMask).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
