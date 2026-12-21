import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { createHistoryState, type CommandSpillController } from './history';
import { useEditorStore } from './editorStore';
import type { LayerResourceBridge } from './layerResourceBridge';

function spilledController(bytes: number, initiallySpilled = true): CommandSpillController {
  let spilled = initiallySpilled;
  return {
    canSpill: () => !spilled,
    residentMemoryBytes: () => (spilled ? 0 : bytes),
    needsHydration: () => spilled,
    beginSpill: async () => {
      spilled = true;
      return true;
    },
    hydrate: async () => {
      spilled = false;
      return true;
    },
  };
}

function createFlipTrackingBridge(onFlip: () => void): LayerResourceBridge {
  return {
    createLayer: vi.fn(),
    duplicateLayer: vi.fn(),
    disposeLayer: vi.fn(),
    disposeBackup: vi.fn(),
    flipLayer: vi.fn(() => onFlip()),
    rotateLayer: vi.fn(),
    clearLayer: vi.fn(),
    createMask: vi.fn(),
    deleteMask: vi.fn(),
    copyLayer: vi.fn(),
    restoreLayer: vi.fn(),
    replaceLayer: vi.fn(),
    copyMask: vi.fn(),
    restoreMask: vi.fn(),
    replaceMask: vi.fn(),
    uploadMask: vi.fn(),
    applyMask: vi.fn(),
    applyCoverage: vi.fn(),
    applyCoverageRegion: vi.fn(),
    applyImage: vi.fn(),
    applyDisplacementWarp: vi.fn(),
    resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(),
    invalidateEffectCaches: vi.fn(),
    captureHistogram: () => null,
    captureCompositeSample: () => null,
    getPerfStats: () => ({} as ReturnType<LayerResourceBridge['getPerfStats']>),
    runBenchmark: () => null,
  };
}

afterEach(() => {
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
});

describe('History memory eviction through the editor store', () => {
  it('retires an older spilled tile diff when Flip Layer, billed only for the active selection, is evicted', () => {
    const doc = createBlankDocument(10, 10, 'Flip eviction');
    const layerId = doc.layers[0]!.id;
    let photoPixels = 'initial';
    const bridge = createFlipTrackingBridge(() => {
      photoPixels = photoPixels.endsWith(':flipped')
        ? photoPixels.slice(0, -':flipped'.length)
        : `${photoPixels}:flipped`;
    });

    useEditorStore.getState().setResourceBridge(bridge);
    useEditorStore.getState().setDocument(doc);

    const mask1 = new Float32Array(100);
    mask1.fill(1, 0, 50);
    const mask2 = new Float32Array(100);
    mask2.fill(1, 50, 100);
    const sel1 = createSelectionFromMask(10, 10, mask1);
    const sel2 = createSelectionFromMask(10, 10, mask2);
    useEditorStore.setState({ history: createHistoryState(100, 10_000) });

    // 1. Spilled Brush tile diff before any selection exists (0B resident, no retainedSelectionBuffers).
    const disposeBrush = vi.fn();
    photoPixels = 'painted';
    useEditorStore.getState().commitCompletedResourceCommand(
      'Brush',
      () => { photoPixels = 'painted'; },
      () => {
        if (photoPixels !== 'painted') {
          throw new Error('Raster history restore refused because the drawable no longer matches its expected state.');
        }
        photoPixels = 'initial';
      },
      undefined,
      4096,
      { spillController: spilledController(4096, true), disposeRetainedSnapshots: disposeBrush },
    );

    // 2. Make selection 1, then clamp budget so 1 selection mask fits and 2 exceed it.
    useEditorStore.getState().applySelection(sel1, 'replace', 'Select 1');
    const oneSelectionBytes = useEditorStore.getState().history.estimatedMemoryBytes;
    expect(oneSelectionBytes).toBeGreaterThan(0);
    useEditorStore.setState((state) => ({
      history: { ...state.history, maxMemoryBytes: oneSelectionBytes + 1 },
    }));

    // 3. Flip Layer Horizontal while selection 1 is active.
    //    editorStore.ts:6133 commits with memoryBytes=undefined, spill=undefined;
    //    pushCompletedCommand bills retainedSelectionBuffers=[sel1].
    useEditorStore.getState().flipLayer(layerId, 'horizontal');
    expect(photoPixels).toBe('painted:flipped');

    // 4. Replace selection with selection 2 -> exceeds budget -> evicts Select 1 and Flip Layer Horizontal.
    useEditorStore.getState().applySelection(sel2, 'replace', 'Select 2');

    const labels = useEditorStore.getState().history.undoStack.map((entry) => entry.label);
    expect(labels).not.toContain('Flip Layer Horizontal');

    expect(() => {
      while (useEditorStore.getState().history.undoStack.length > 0) {
        useEditorStore.getState().undo();
      }
    }).not.toThrow();
    expect(disposeBrush).toHaveBeenCalledTimes(1);
  });

  it('retires an older spilled tile diff when a zero-byte Rotate 90° CW is evicted under an active selection', () => {
    const doc = createBlankDocument(10, 10, 'Rotate eviction');
    let photoPixels = 'initial';

    useEditorStore.getState().setDocument(doc);
    const mask1 = new Float32Array(100);
    mask1.fill(1, 0, 50);
    const mask2 = new Float32Array(100);
    mask2.fill(1, 50, 100);
    const sel1 = createSelectionFromMask(10, 10, mask1);
    const sel2 = createSelectionFromMask(10, 10, mask2);
    useEditorStore.setState({ history: createHistoryState(100, 10_000) });

    const disposeBrush = vi.fn();
    photoPixels = 'painted';
    useEditorStore.getState().commitCompletedResourceCommand(
      'Brush',
      () => { photoPixels = 'painted'; },
      () => {
        if (photoPixels !== 'painted') {
          throw new Error('Raster history restore refused because the drawable no longer matches its expected state.');
        }
        photoPixels = 'initial';
      },
      undefined,
      4096,
      { spillController: spilledController(4096, true), disposeRetainedSnapshots: disposeBrush },
    );

    useEditorStore.getState().applySelection(sel1, 'replace', 'Select 1');
    const oneSelectionBytes = useEditorStore.getState().history.estimatedMemoryBytes;
    expect(oneSelectionBytes).toBeGreaterThan(0);
    useEditorStore.setState((state) => ({
      history: { ...state.history, maxMemoryBytes: oneSelectionBytes + 1 },
    }));

    // Invertible geometry (boundedGeometryTransaction.ts:183-191) commits with memoryBytes=0, no spillController.
    const beforeRotate = useEditorStore.getState().document!;
    const afterRotate = { ...beforeRotate, revision: beforeRotate.revision + 1 };
    photoPixels = 'painted:rotated90';
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Rotate 90° CW',
      beforeRotate,
      afterRotate,
      () => { photoPixels = 'painted:rotated90'; },
      () => { photoPixels = 'painted'; },
      undefined,
      0,
    );

    useEditorStore.getState().applySelection(sel2, 'replace', 'Select 2');

    const labels = useEditorStore.getState().history.undoStack.map((entry) => entry.label);
    expect(labels).not.toContain('Rotate 90° CW');

    expect(() => {
      while (useEditorStore.getState().history.undoStack.length > 0) {
        useEditorStore.getState().undo();
      }
    }).not.toThrow();
    expect(disposeBrush).toHaveBeenCalledTimes(1);
  });
});
