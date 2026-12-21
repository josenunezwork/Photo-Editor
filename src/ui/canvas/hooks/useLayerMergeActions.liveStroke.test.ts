// @vitest-environment jsdom
// The merges read the composite before the store sees their command, so the store cannot roll a
// stroke still in progress back for them. Each must do it before its first readback, or the merged
// pixels keep half a stroke that no History step owns.
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { registerLiveRasterGesture, useEditorStore } from '@/state/editorStore';

import { useLayerMergeActions } from './useLayerMergeActions';

afterEach(() => {
  useEditorStore.getState().setDocument(null);
});

describe('merges and a stroke still in progress', () => {
  it.each(['flattenImage', 'stampVisible', 'mergeDown'] as const)('%s rolls the stroke back before it reads the composite', (action) => {
    useEditorStore.getState().setDocument(createBlankDocument(16, 8, 'Photo'));
    useEditorStore.getState().addLayer();
    const order: string[] = [];
    const compositor = {
      invalidate: vi.fn(),
      readCompositePixelsSrgb: vi.fn(() => {
        order.push('read');
        return { width: 16, height: 8, data: new Uint8Array(16 * 8 * 4) };
      }),
      uploadPixelsToLayer: vi.fn(),
    } as unknown as Compositor;
    const unregister = registerLiveRasterGesture(() => { order.push('roll back'); });

    try {
      const { result } = renderHook(() => useLayerMergeActions({
        commitCompletedDocumentResourceCommand: vi.fn(() => null),
        commitCropRef: { current: null },
        compositorRef: { current: compositor },
        deferHeavyWork: vi.fn(async () => {}),
        showToast: vi.fn(),
      }));
      result.current[action]();
    } finally {
      unregister();
    }

    expect(order.slice(0, 2)).toEqual(['roll back', 'read']);
  });
});
