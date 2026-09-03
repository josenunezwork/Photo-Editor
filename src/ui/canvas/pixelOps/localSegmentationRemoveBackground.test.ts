import { describe, expect, it } from 'vitest';

import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/editorStore';
import {
  prepareRemoveBackgroundReview,
  removeBackgroundReviewIsCurrent,
} from './localSegmentationRemoveBackground';

function activeDocument() {
  const document = useEditorStore.getState().document;
  if (!document) throw new Error('Expected test document.');
  return document;
}

function bridge(): LayerResourceBridge {
  return {
    createMask: () => undefined, uploadMask: () => undefined, deleteMask: () => undefined,
  } as unknown as LayerResourceBridge;
}

describe('reviewed local background removal binding', () => {
  it('rejects a locked active layer before a mask confirmation is opened', () => {
    useEditorStore.getState().newDocument(4, 2, 'transparent');
    const document = activeDocument();
    useEditorStore.getState().selectAll();
    useEditorStore.getState().setLayerLocked(document.activeLayerId!, true);

    expect(prepareRemoveBackgroundReview(activeDocument(), 3, bridge())).toEqual({
      status: 'unavailable',
      reason: 'Unlock the active pixel layer before removing its background.',
    });
  });

  it('fails closed when the exact reviewed selection or canvas generation changes', () => {
    useEditorStore.getState().newDocument(4, 2, 'transparent');
    useEditorStore.getState().selectAll();
    const resourceBridge = bridge();
    const prepared = prepareRemoveBackgroundReview(activeDocument(), 3, resourceBridge);
    if (prepared.status !== 'ready') throw new Error('Expected ready review binding.');

    expect(removeBackgroundReviewIsCurrent(prepared.binding, activeDocument(), 3, resourceBridge)).toBe(true);
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(4, 2, new Float32Array([1, 0, 0, 0, 0, 0, 0, 0])), 'Change selection');
    expect(removeBackgroundReviewIsCurrent(prepared.binding, activeDocument(), 3, resourceBridge)).toBe(false);
    expect(removeBackgroundReviewIsCurrent(prepared.binding, prepared.binding.document, 4, resourceBridge)).toBe(false);
  });

  it('uses the existing reversible selection-mask history path, so Undo restores the layer', () => {
    useEditorStore.getState().newDocument(4, 2, 'transparent');
    let uploaded: Float32Array | null = null;
    let deleted = 0;
    const resourceBridge = bridge();
    resourceBridge.uploadMask = (_layerId, _width, _height, bytes) => { uploaded = new Float32Array(bytes); };
    resourceBridge.deleteMask = () => { deleted += 1; };
    useEditorStore.getState().setResourceBridge(resourceBridge);
    useEditorStore.getState().selectAll();
    const document = activeDocument();
    const layerId = document.activeLayerId;
    useEditorStore.getState().addLayerMask('selection');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.hasMask).toBe(true);
    expect(uploaded).toEqual(new Float32Array(8).fill(1));

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.hasMask).toBe(false);
    expect(deleted).toBe(1);
  });

  it('does not publish mask metadata or history when the checked upload loses its bridge', () => {
    useEditorStore.getState().newDocument(4, 2, 'transparent');
    useEditorStore.getState().selectAll();
    const layerId = activeDocument().activeLayerId!;
    const beforeHistory = useEditorStore.getState().history.undoStack.length;
    const failing = bridge();
    failing.uploadMask = () => { useEditorStore.getState().setResourceBridge(null); };
    useEditorStore.getState().setResourceBridge(failing);
    expect(() => useEditorStore.getState().addLayerMask('selection')).toThrow('backing store changed');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.hasMask).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(beforeHistory);
  });
});
