import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { executeAgentManageLayerMaskV1 } from './agentLayerMaskExecution';

const SIZE = 8;

/**
 * A bridge whose mask store is real: `createMask` allocates a uniform plane,
 * `uploadMask` keeps the Float32 data it is handed, and `readMaskPixels`
 * quantizes it back the way the compositor does. A metadata-only executor
 * leaves this store empty, which is exactly the defect G7 records.
 */
function bridge() {
  const masks = new Map<string, { width: number; height: number; data: Float32Array }>();
  const calls: string[] = [];
  const stub = {
    createLayer: vi.fn(),
    duplicateLayer: vi.fn(),
    disposeLayer: vi.fn((layerId: string) => { calls.push(`disposeLayer:${layerId}`); masks.delete(layerId); }),
    disposeBackup: vi.fn(),
    flipLayer: vi.fn(),
    rotateLayer: vi.fn(),
    clearLayer: vi.fn(),
    createMask: vi.fn((layer: Layer, fill: number) => {
      calls.push(`createMask:${layer.id}:${fill}`);
      masks.set(layer.id, { width: SIZE, height: SIZE, data: new Float32Array(SIZE * SIZE).fill(fill) });
    }),
    deleteMask: vi.fn((layerId: string) => { calls.push(`deleteMask:${layerId}`); masks.delete(layerId); }),
    copyLayer: vi.fn(),
    restoreLayer: vi.fn(),
    replaceLayer: vi.fn(),
    copyMask: vi.fn(),
    restoreMask: vi.fn(),
    replaceMask: vi.fn(),
    uploadMask: vi.fn((layerId: string, width: number, height: number, data: Float32Array) => {
      calls.push(`uploadMask:${layerId}`);
      masks.set(layerId, { width, height, data: new Float32Array(data) });
    }),
    applyMask: vi.fn(),
    applyCoverage: vi.fn(),
    applyCoverageRegion: vi.fn(),
  } as unknown as LayerResourceBridge;
  return { stub, calls, masks };
}

/** The left half selected, on a document whose layer fills it exactly. */
function leftHalfFixture() {
  const layer = createRasterLayer({ id: 'layer-1', name: 'Layer', width: SIZE, height: SIZE });
  useEditorStore.getState().setDocument(
    createDocument({ id: 'doc-1', name: 'Document', width: SIZE, height: SIZE, layers: [layer], activeLayerId: layer.id }),
  );
  const mask = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE / 2; x += 1) mask[y * SIZE + x] = 1;
  useEditorStore.getState().setSelectionDirect(createSelectionFromMask(SIZE, SIZE, mask), 'Seed selection');
  return useEditorStore.getState().document!;
}

function maskColumns(data: Float32Array): { left: number; right: number } {
  let left = 0;
  let right = 0;
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      if (x < SIZE / 2) left += data[y * SIZE + x]!;
      else right += data[y * SIZE + x]!;
    }
  }
  return { left, right };
}

describe('agent layer-mask resource allocation', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.getState().setResourceBridge(null);
  });

  it('gives an agent selection mask real, non-uniform pixels with exact undo and redo', async () => {
    const host = bridge();
    useEditorStore.getState().setResourceBridge(host.stub);
    const before = leftHalfFixture();

    await expect(executeAgentManageLayerMaskV1({ operation: 'add-mask-from-selection' }, { expectedDocument: before }))
      .resolves.toMatchObject({ code: 'committed' });

    expect(useEditorStore.getState().document?.layers[0]?.hasMask).toBe(true);
    const uploaded = host.masks.get('layer-1');
    expect(uploaded).toBeDefined();
    expect({ width: uploaded!.width, height: uploaded!.height }).toEqual({ width: SIZE, height: SIZE });
    // Non-uniform, and on the side the person selected.
    expect(maskColumns(uploaded!.data)).toEqual({ left: (SIZE * SIZE) / 2, right: 0 });

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers[0]?.hasMask).toBe(false);
    expect(host.masks.has('layer-1')).toBe(false);

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers[0]?.hasMask).toBe(true);
    const restored = host.masks.get('layer-1');
    expect(restored).toBeDefined();
    expect(maskColumns(restored!.data)).toEqual({ left: (SIZE * SIZE) / 2, right: 0 });
  });

  it('allocates uniform white and black masks and refuses every creation without a backing store', async () => {
    const host = bridge();
    useEditorStore.getState().setResourceBridge(host.stub);
    const white = leftHalfFixture();
    await expect(executeAgentManageLayerMaskV1({ operation: 'add-white-mask' }, { expectedDocument: white }))
      .resolves.toMatchObject({ code: 'committed' });
    expect(Array.from(host.masks.get('layer-1')!.data).every((value) => value === 1)).toBe(true);

    const black = leftHalfFixture();
    await expect(executeAgentManageLayerMaskV1({ operation: 'add-black-mask' }, { expectedDocument: black }))
      .resolves.toMatchObject({ code: 'committed' });
    expect(Array.from(host.masks.get('layer-1')!.data).every((value) => value === 0)).toBe(true);

    // A mask no compositor holds is the defect, not a lesser success.
    useEditorStore.getState().setResourceBridge(null);
    const unbacked = leftHalfFixture();
    const history = useEditorStore.getState().history;
    for (const operation of ['add-white-mask', 'add-black-mask', 'add-mask-from-selection'] as const) {
      await expect(executeAgentManageLayerMaskV1({ operation }, { expectedDocument: unbacked }))
        .resolves.toMatchObject({ code: 'resource-bridge-unavailable' });
    }
    expect(useEditorStore.getState().history).toBe(history);
  });
});
