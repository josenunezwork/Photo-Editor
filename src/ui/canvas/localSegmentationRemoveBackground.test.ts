import { describe, expect, it } from 'vitest';

import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import {
  prepareRemoveBackgroundReview,
  removeBackgroundReviewIsCurrent,
} from './localSegmentationRemoveBackground';

function activeDocument() {
  const document = useEditorStore.getState().document;
  if (!document) throw new Error('Expected test document.');
  return document;
}

describe('reviewed local background removal binding', () => {
  it('rejects a locked active layer before a mask confirmation is opened', () => {
    useEditorStore.getState().newDocument(4, 2, 'transparent');
    const document = activeDocument();
    useEditorStore.getState().selectAll();
    useEditorStore.getState().setLayerLocked(document.activeLayerId!, true);

    expect(prepareRemoveBackgroundReview(activeDocument(), 3)).toEqual({
      status: 'unavailable',
      reason: 'Unlock the active pixel layer before removing its background.',
    });
  });

  it('fails closed when the exact reviewed selection or canvas generation changes', () => {
    useEditorStore.getState().newDocument(4, 2, 'transparent');
    useEditorStore.getState().selectAll();
    const prepared = prepareRemoveBackgroundReview(activeDocument(), 3);
    if (prepared.status !== 'ready') throw new Error('Expected ready review binding.');

    expect(removeBackgroundReviewIsCurrent(prepared.binding, activeDocument(), 3)).toBe(true);
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(4, 2, new Float32Array([1, 0, 0, 0, 0, 0, 0, 0])), 'Change selection');
    expect(removeBackgroundReviewIsCurrent(prepared.binding, activeDocument(), 3)).toBe(false);
    expect(removeBackgroundReviewIsCurrent(prepared.binding, prepared.binding.document, 4)).toBe(false);
  });

  it('uses the existing reversible selection-mask history path, so Undo restores the layer', () => {
    useEditorStore.getState().newDocument(4, 2, 'transparent');
    useEditorStore.getState().selectAll();
    const document = activeDocument();
    const layerId = document.activeLayerId;
    useEditorStore.getState().addLayerMask('selection');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.hasMask).toBe(true);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.hasMask).toBe(false);
  });
});
