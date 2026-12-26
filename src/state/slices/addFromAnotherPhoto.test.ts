import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PLACED_LIGHT_LUT_ID, madeByMatchColor, madeByPlacedLight, matchColorLutTitle } from '@/lib/effect/effectName';
import { createDocument } from '@/model/Document';
import { createId, createRasterLayer } from '@/model/Layer';
import { createLutAsset } from '@/model/LutAsset';
import { shapePathFromRect, validateVectorContent } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

function createStubBridge(): LayerResourceBridge & {
  readonly createdLayers: string[];
  readonly createdMasks: string[];
  readonly disposedLayers: string[];
} {
  const createdLayers: string[] = [];
  const createdMasks: string[] = [];
  const disposedLayers: string[] = [];
  return {
    createdLayers,
    createdMasks,
    disposedLayers,
    createLayer: vi.fn((layer) => { createdLayers.push(layer.id); }),
    installLayerPixelsChecked: vi.fn((layer) => { createdLayers.push(layer.id); return true; }),
    duplicateLayer: vi.fn(),
    disposeLayer: vi.fn((layerId) => { disposedLayers.push(layerId); }),
    disposeBackup: vi.fn(),
    flipLayer: vi.fn(),
    rotateLayer: vi.fn(),
    clearLayer: vi.fn(),
    createMask: vi.fn((layer) => { createdMasks.push(layer.id); }),
    deleteMask: vi.fn(),
    copyLayer: vi.fn(),
    restoreLayer: vi.fn(),
    replaceLayer: vi.fn(),
    copyMask: vi.fn(),
    restoreMask: vi.fn(),
    replaceMask: vi.fn(),
    uploadMask: vi.fn(),
    uploadMaskTopDown: vi.fn(),
    applyMask: vi.fn(),
    applyCoverage: vi.fn(),
    applyCoverageRegion: vi.fn(),
    applyImage: vi.fn(),
    applyDisplacementWarp: vi.fn(),
    resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(),
    invalidateEffectCaches: vi.fn(),
    captureHistogram: vi.fn(() => null),
    captureCompositeSample: vi.fn(() => null),
    getPerfStats: vi.fn(() => null),
    runBenchmark: vi.fn(() => null),
  };
}

async function makeLut(gain: number, label: string) {
  const data = Float32Array.from({ length: 24 }, (_, at) => ((Math.floor(at / 3) >> (at % 3)) & 1) * gain);
  return createLutAsset(createId(PLACED_LIGHT_LUT_ID), {
    title: matchColorLutTitle(label),
    size: 2,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    data,
  });
}

describe('addFromAnotherPhoto store slice', () => {
  beforeEach(() => {
    const doc = createDocument({
      name: 'Living Room',
      width: 400,
      height: 300,
      layers: [createRasterLayer({ name: 'Background', width: 400, height: 300 })],
    });
    useEditorStore.getState().setDocument(doc);
  });

  it('adds masked layer, adjustments, LUT, and ground shadow in one Undo step and restores on Redo', async () => {
    const bridge = createStubBridge();
    useEditorStore.getState().setResourceBridge(bridge);
    const before = useEditorStore.getState().document!;
    const lut = await makeLut(0.8, 'Living Room');
    const shadowContent = validateVectorContent({
      shapes: [{
        id: createId('shape'),
        path: shapePathFromRect('ellipse', { x: 120, y: 210, w: 120, h: 24 }),
        fill: { color: '#000000', alpha: 0.8, enabled: true },
        stroke: { color: '#000000', alpha: 1, enabled: false, width: 0 },
      }],
    })!;

    const result = useEditorStore.getState().addFromAnotherPhoto({
      source: before,
      layerName: 'Dog',
      width: 10,
      height: 10,
      pixels: new Uint8Array(10 * 10 * 4).fill(200),
      mask: new Float32Array(10 * 10).fill(1),
      offset: { x: 100, y: 100 },
      size: { w: 120, h: 120 },
      lightAsset: lut,
      lightOpacity: 0.85,
      blurSourcePx: 0.9,
      grain: { intensity: 0.08, size: 1.4, monochrome: true },
      shadow: { content: shadowContent, blur: 10, opacity: 0.4 },
    });

    expect(result).not.toBeNull();
    const after = useEditorStore.getState().document!;
    expect(after.layers).toHaveLength(3);
    expect(after.layers[1]!.name).toMatch(/^Contact Shadow/);
    expect(after.layers[1]!.blendMode).toBe('multiply');
    expect(after.layers[2]!.name).toMatch(/^Dog/);
    expect(after.layers[2]!.hasMask).toBe(true);
    expect(after.layers[2]!.effects.map((e) => e.type)).toEqual(['gaussian-blur', '3d-lut', 'film-grain']);
    const matchNode = after.layers[2]!.effects.find((e) => e.type === '3d-lut')!;
    expect(madeByMatchColor(matchNode)).toBe(true);
    expect(madeByPlacedLight(matchNode)).toBe(true);
    expect(after.lutAssets[String(matchNode.params.assetId)]?.title).toContain('Living Room');
    expect(after.activeLayerId).toBe(result!.layerId);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    // One single Undo removes both the added layer and its Contact Shadow layer + LUT asset.
    useEditorStore.getState().undo();
    const undone = useEditorStore.getState().document!;
    expect(undone.layers).toHaveLength(1);
    expect(Object.keys(undone.lutAssets)).toHaveLength(0);
    expect(bridge.disposedLayers).toContain(result!.layerId);
    expect(bridge.disposedLayers).toContain(result!.shadowLayerId);

    // One Redo brings everything back.
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(3);
  });

  it('replaces Match Color LUT on Match again in one Undo step while preserving strength opacity', async () => {
    const bridge = createStubBridge();
    useEditorStore.getState().setResourceBridge(bridge);
    const before = useEditorStore.getState().document!;
    const lut1 = await makeLut(0.9, 'Window');
    const lut2 = await makeLut(0.5, 'Corner');

    const added = useEditorStore.getState().addFromAnotherPhoto({
      source: before,
      layerName: 'Mug',
      width: 4,
      height: 4,
      pixels: new Uint8Array(4 * 4 * 4).fill(180),
      mask: new Float32Array(4 * 4).fill(1),
      offset: { x: 10, y: 10 },
      size: { w: 40, h: 40 },
      lightAsset: lut1,
      lightOpacity: 0.65,
      blurSourcePx: 0,
      grain: null,
      shadow: null,
    })!;

    expect(useEditorStore.getState().document!.layers).toHaveLength(2);
    const replaced = useEditorStore.getState().replaceLayerMatchColor(added.layerId, lut2, 'Match light again');
    expect(replaced).toBe(true);

    const updatedLayer = useEditorStore.getState().document!.layers.find((l) => l.id === added.layerId)!;
    const matchNode = updatedLayer.effects.find((e) => e.type === '3d-lut')!;
    expect(matchNode.params.digest).toBe(lut2.digest);
    expect(matchNode.opacity).toBeCloseTo(0.65, 5);

    useEditorStore.getState().undo();
    const restoredLayer = useEditorStore.getState().document!.layers.find((l) => l.id === added.layerId)!;
    expect(restoredLayer.effects.find((e) => e.type === '3d-lut')!.params.digest).toBe(lut1.digest);
  });
});
