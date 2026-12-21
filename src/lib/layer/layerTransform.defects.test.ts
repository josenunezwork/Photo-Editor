import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { projectLayerAlignment } from '@/lib/layer/layerAlignment';
import { maskGeometry } from '@/lib/layer/maskProperties';
import { createDocument } from '@/model/Document';
import {
  activeLayerOf,
  createRasterLayer,
  createTextContent,
  type Layer,
  type LayerQuad,
} from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { createVectorFill, createVectorStroke, shapePathFromRect, type VectorContent } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

const baseline = useEditorStore.getState();

function makeBridge(overrides: Partial<LayerResourceBridge> = {}): LayerResourceBridge {
  return {
    createLayer: () => {},
    duplicateLayer: () => {},
    disposeLayer: () => {},
    disposeBackup: () => {},
    flipLayer: () => {},
    rotateLayer: () => {},
    clearLayer: () => {},
    createMask: () => {},
    deleteMask: () => {},
    copyLayer: () => {},
    restoreLayer: () => {},
    replaceLayer: () => {},
    copyMask: () => {},
    restoreMask: () => {},
    replaceMask: () => {},
    uploadMask: () => {},
    applyMask: () => {},
    applyCoverage: () => {},
    applyCoverageRegion: () => {},
    applyImage: () => {},
    applyDisplacementWarp: () => {},
    resampleDrawable: () => {},
    invalidateEffectCache: () => {},
    invalidateEffectCaches: () => {},
    captureHistogram: () => null,
    captureCompositeSample: () => null,
    getPerfStats: () => null,
    runBenchmark: () => null,
    ...overrides,
  };
}

function makeSelectionBox(docW: number, docH: number, x: number, y: number, w: number, h: number) {
  const data = new Float32Array(docW * docH);
  for (let row = y; row < y + h; row += 1) {
    for (let col = x; col < x + w; col += 1) {
      data[row * docW + col] = 1;
    }
  }
  return createSelectionFromMask(docW, docH, data);
}

describe('layer transform, align, flip, crop, reset, and Undo behaviour', () => {
  beforeEach(() => {
    useEditorStore.setState(baseline, true);
  });

  afterEach(() => {
    useEditorStore.setState(baseline, true);
  });

  it('undoes and redoes a full chain of move, rotate, resize, distort, fit, reset, and preserves odd layer names', () => {
    const oddName = 'Logo <svg> "v2" [a+b]* \\ 🦊';
    const layer = createRasterLayer({ id: 'l1', name: oddName, width: 40, height: 20, offset: { x: 10, y: 10 } });
    const doc = {
      ...createDocument({ id: 'd1', name: 'Doc [1]', width: 200, height: 100, layers: [layer], activeLayerId: 'l1' }),
      selection: makeSelectionBox(200, 100, 50, 20, 100, 60),
    };
    useEditorStore.getState().setDocument(doc);
    const snapshots = [useEditorStore.getState().document!];

    const record = (action: () => void) => {
      action();
      snapshots.push(useEditorStore.getState().document!);
    };

    record(() => useEditorStore.getState().setLayerOffset('l1', { x: 25, y: 15 }));
    record(() => useEditorStore.getState().rotateLayerByDegrees('l1', 90));
    record(() => useEditorStore.getState().setLayerSize('l1', { w: 80, h: 40 }));
    // After 90 deg CW rotation of (25,15,80x40), corner 0 is at (85,-5); nudging it to (95,-5) keeps a valid convex quad.
    record(() => useEditorStore.getState().setLayerCorner('l1', 0, { x: 95, y: -5 }));
    record(() => useEditorStore.getState().fitLayerToBounds('l1', 'selection'));
    record(() => useEditorStore.getState().resetLayerTransform('l1'));

    expect(useEditorStore.getState().history.undoStack).toHaveLength(6);
    expect(activeLayerOf(useEditorStore.getState().document)?.name).toBe(oddName);
    expect(activeLayerOf(useEditorStore.getState().document)).toMatchObject({
      offset: { x: 0, y: 0 },
      rotation: 0,
      size: { w: 40, h: 20 },
    });
    expect(activeLayerOf(useEditorStore.getState().document)?.quad).toBeUndefined();

    // Undo every single step back to the initial document.
    for (let i = snapshots.length - 2; i >= 0; i -= 1) {
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document).toEqual(snapshots[i]);
    }
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Redo every single step back to the final state.
    for (let i = 1; i < snapshots.length; i += 1) {
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document).toEqual(snapshots[i]);
    }
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
  });

  it('allows a second run after a first: four 90-degree rotations return upright and allow cropLayerToBounds with exact Undo', () => {
    const resamples: Array<{ kind: string; rect: { x: number; y: number; w: number; h: number } }> = [];
    const bridge = makeBridge({
      resampleDrawable: (_id, kind, rect) => { resamples.push({ kind, rect }); },
    });
    const layer = createRasterLayer({ id: 'l1', name: 'Banner', width: 100, height: 40, offset: { x: -20, y: 10 } });
    const doc = createDocument({ id: 'd1', name: 'Spin', width: 100, height: 100, layers: [layer], activeLayerId: 'l1' });
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().setResourceBridge(bridge);

    for (let i = 0; i < 4; i += 1) {
      useEditorStore.getState().rotateLayerByDegrees('l1', 90);
    }
    const afterFourTurns = useEditorStore.getState().document!;
    expect(activeLayerOf(afterFourTurns)?.rotation).toBeCloseTo(2 * Math.PI);

    useEditorStore.getState().cropLayerToBounds('l1', 'canvas');
    expect(resamples).toHaveLength(1);
    expect(activeLayerOf(useEditorStore.getState().document)).toMatchObject({
      offset: { x: 0, y: 10 },
      size: { w: 80, h: 40 },
      sourceSize: { w: 80, h: 40 },
    });

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toEqual(afterFourTurns);
  });

  it(
    'DEFECT: multi-layer alignLayerSelection / projectLayerAlignment silently no-ops whenever a selected layer has an unlinked mask (layerAlignment.ts:87)',
    () => {
      const unlinked: Layer = {
        ...createRasterLayer({ id: 'a', name: 'Unlinked', width: 20, height: 20, offset: { x: 30, y: 10 } }),
        hasMask: true,
        maskLinked: false,
      };
      const plain = createRasterLayer({ id: 'b', name: 'Plain', width: 20, height: 20, offset: { x: 50, y: 40 } });
      const before = createDocument({
        id: 'align-doc',
        name: 'Align',
        width: 100,
        height: 100,
        layers: [unlinked, plain],
        activeLayerId: 'a',
      });

      const projected = projectLayerAlignment(before, ['a', 'b'], 'left', 'canvas');
      expect(projected).not.toBe(before);
      expect(projected.layers[0]?.offset).toEqual({ x: 0, y: 10 });
      expect(projected.layers[1]?.offset).toEqual({ x: 0, y: 40 });
      // Unlinked mask must stay anchored at its original document x=30 via maskProperties.offset.x = +30.
      expect(maskGeometry(projected.layers[0]!).offset).toEqual({ x: 30, y: 10 });

      // Same failure through the store action with Undo.
      useEditorStore.getState().setDocument(before);
      useEditorStore.getState().setLayerSelection(['a', 'b'], 'a');
      useEditorStore.getState().alignLayerSelection({
        expectedDocument: useEditorStore.getState().document!,
        memberIds: ['a', 'b'],
        kind: 'left',
        target: 'canvas',
      });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    },
  );

  it(
    'DEFECT: fitLayerToBounds on a quad layer moves offset without compensating an unlinked mask (layerQuad.ts:261)',
    () => {
      const quad: LayerQuad = {
        corners: [{ x: 20, y: 20 }, { x: 60, y: 20 }, { x: 60, y: 60 }, { x: 20, y: 60 }],
      };
      const warped: Layer = {
        ...createRasterLayer({ id: 'q1', name: 'QuadMask', width: 40, height: 40, offset: { x: 20, y: 20 } }),
        quad,
        hasMask: true,
        maskLinked: false,
      };
      const doc = createDocument({ id: 'd', name: 'UnlinkedQuad', width: 200, height: 100, layers: [warped], activeLayerId: 'q1' });
      useEditorStore.getState().setDocument(doc);

      // Fit quad layer to 200x100 canvas -> moves offset from (20,20) to (50,0), so unlinked maskProperties.offset must compensate (-30, +20).
      useEditorStore.getState().fitLayerToBounds('q1', 'canvas');
      const fittedQuad = useEditorStore.getState().document!.layers[0]!;
      expect(fittedQuad.maskProperties?.offset).toEqual({ x: 20 - fittedQuad.offset.x, y: 20 - fittedQuad.offset.y });
    },
  );

  it(
    'DEFECT: resetLayerTransform resets offset to (0,0) without compensating an unlinked mask (layerPlacementSlice.ts:183)',
    () => {
      const shifted: Layer = {
        ...createRasterLayer({ id: 's1', name: 'ShiftedMask', width: 40, height: 40, offset: { x: 50, y: 30 } }),
        hasMask: true,
        maskLinked: false,
      };
      const doc = createDocument({ id: 'd', name: 'UnlinkedReset', width: 200, height: 100, layers: [shifted], activeLayerId: 's1' });
      useEditorStore.getState().setDocument(doc);

      // Reset shifted layer -> moves offset from (50,30) to (0,0), so unlinked mask must remain at document (50,30).
      useEditorStore.getState().resetLayerTransform('s1');
      const resetLayer = useEditorStore.getState().document!.layers[0]!;
      expect(maskGeometry(resetLayer).offset).toEqual({ x: 50, y: 30 });
    },
  );

  it(
    'DEFECT: flipLayer on an editable text layer mutates only transient GPU bytes without recording reflection in document model (editorStore.ts:5813-5832)',
    () => {
      const textLayer: Layer = {
        ...createRasterLayer({ id: 't1', name: 'Headline', width: 80, height: 30, offset: { x: 10, y: 10 } }),
        text: createTextContent(80, 30),
      };
      const doc = createDocument({ id: 'flip-text', name: 'TextFlip', width: 100, height: 100, layers: [textLayer], activeLayerId: 't1' });
      useEditorStore.getState().setDocument(doc);
      useEditorStore.getState().setResourceBridge(makeBridge());

      useEditorStore.getState().flipLayer('t1', 'horizontal');
      const after = activeLayerOf(useEditorStore.getState().document)!;
      // Like flipDocument on editable text (documentGeometry.ts:344-350), flipping a text layer must preserve reflection in model geometry (quad) so edits/saves do not un-flip it.
      expect(after.quad).toBeDefined();
    },
  );

  it(
    'DEFECT: flipLayer on a rotated raster layer flips raw source bytes without negating layer.rotation, flipping along the wrong visual axis (editorStore.ts:5813-5832)',
    () => {
      const flips: Array<{ layerId: string; horizontal: boolean; vertical: boolean }> = [];
      const rotated = createRasterLayer({ id: 'r1', name: 'Rotated', width: 80, height: 40, offset: { x: 10, y: 30 }, rotation: Math.PI / 4 });
      const warped: Layer = {
        ...createRasterLayer({ id: 'q1', name: 'Warped', width: 80, height: 40, offset: { x: 0, y: 0 } }),
        quad: { corners: [{ x: 20, y: 0 }, { x: 80, y: 0 }, { x: 90, y: 40 }, { x: 0, y: 40 }] },
      };
      const doc = createDocument({ id: 'flip-rot', name: 'RotFlip', width: 100, height: 100, layers: [rotated, warped], activeLayerId: 'r1' });
      useEditorStore.getState().setDocument(doc);
      useEditorStore.getState().setResourceBridge(makeBridge({
        flipLayer: (layerId, horizontal, vertical) => { flips.push({ layerId, horizontal, vertical }); },
      }));

      useEditorStore.getState().flipLayer('r1', 'horizontal');
      const after = activeLayerOf(useEditorStore.getState().document)!;
      // Conjugation F_x * R(theta) = R(-theta) * F_x: physically flipping source pixels horizontally requires negating residual rotation so the layer flips horizontally on canvas.
      expect(after.rotation).toBeCloseTo(-Math.PI / 4, 10);
      expect(flips).toEqual([{ layerId: 'r1', horizontal: true, vertical: false }]);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

      useEditorStore.getState().undo();
      expect(activeLayerOf(useEditorStore.getState().document)?.rotation).toBeCloseTo(Math.PI / 4, 10);
      expect(flips).toHaveLength(2);

      // Perspective quad raster layer reflects and permutes corners alongside the GPU flip in one History entry.
      useEditorStore.getState().flipLayer('q1', 'horizontal');
      expect(useEditorStore.getState().document!.layers[1]!.quad?.corners).toEqual([
        { x: 10, y: 0 },
        { x: 70, y: 0 },
        { x: 90, y: 40 },
        { x: 0, y: 40 },
      ]);
      expect(flips[2]).toEqual({ layerId: 'q1', horizontal: true, vertical: false });
    },
  );

  it(
    'DEFECT: cropLayerToBounds accepts vector layers and crops offset/sourceSize while leaving layer.vector paths in old uncropped coordinates (editorStore.ts:5841)',
    () => {
      const bridge = makeBridge();
      const vector: VectorContent = {
        shapes: [{
          id: 'shape-1',
          path: shapePathFromRect('rect', { x: 10, y: 10, w: 80, h: 60 }),
          fill: createVectorFill(),
          stroke: createVectorStroke(),
        }],
      };
      const vectorLayer: Layer = {
        ...createRasterLayer({ id: 'v1', name: 'Shape', width: 100, height: 80, offset: { x: -20, y: 0 } }),
        vector,
      };
      const doc = createDocument({ id: 'crop-vec', name: 'CropVec', width: 100, height: 80, layers: [vectorLayer], activeLayerId: 'v1' });
      useEditorStore.getState().setDocument(doc);
      useEditorStore.getState().setResourceBridge(bridge);

      // Vector layers should be refused like text layers (or have their vector coordinates shifted); mutating offset/sourceSize alone desyncs vector geometry.
      useEditorStore.getState().cropLayerToBounds('v1', 'canvas');
      expect(useEditorStore.getState().document!.layers[0]!.offset).toEqual({ x: -20, y: 0 });
    },
  );

  it(
    'DEFECT: cropLayerToBounds resamples a displaced mask at unshifted cropped.sourceRect and leaves stale maskProperties.offset behind (editorStore.ts:5878)',
    () => {
      const resamples: Array<{ layerId: string; kind: string; rect: { x: number; y: number; w: number; h: number } }> = [];
      const bridge = makeBridge({
        resampleDrawable: (layerId, kind, rect) => { resamples.push({ layerId, kind, rect }); },
      });
      const displacedMaskLayer: Layer = {
        ...createRasterLayer({ id: 'm1', name: 'DisplacedMask', width: 100, height: 80, offset: { x: -20, y: 0 } }),
        hasMask: true,
        maskLinked: false,
        maskProperties: { feather: 6, offset: { x: 15, y: 0 } },
      };
      const doc = createDocument({ id: 'crop-mask', name: 'CropMask', width: 100, height: 80, layers: [displacedMaskLayer], activeLayerId: 'm1' });
      useEditorStore.getState().setDocument(doc);
      useEditorStore.getState().setResourceBridge(bridge);

      // Mask sits at document x = -20 + 15 = -5, so cropping to canvas x >= 0 must cut at mask x = 5 (not 20) and clear the baked offset.
      useEditorStore.getState().cropLayerToBounds('m1', 'canvas');
      const maskResample = resamples.find((entry) => entry.layerId === 'm1' && entry.kind === 'mask');
      expect(maskResample?.rect.x).toBe(5);
      expect(useEditorStore.getState().document!.layers[0]!.maskProperties?.offset).toBeUndefined();
      expect(useEditorStore.getState().document!.layers[0]!.maskProperties?.feather).toBe(6);

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.layers[0]!.maskProperties?.offset).toEqual({ x: 15, y: 0 });
    },
  );

  describe('a linked displaced mask turns with Flip Layer and Rotate Layer', () => {
    const masked = (id: string, linked: boolean, extra: Partial<Layer> = {}): Layer => ({
      ...createRasterLayer({ id, name: id, width: 40, height: 20, offset: { x: 30, y: 30 } }),
      hasMask: true, maskEnabled: true, maskLinked: linked,
      maskProperties: { inverted: false, feather: 0, density: 1, offset: { x: 20, y: 10 } },
      ...extra,
    });
    const offsetOf = (id: string) => useEditorStore.getState().document!.layers.find((layer) => layer.id === id)!.maskProperties?.offset;
    const install = (...layers: Layer[]) => {
      useEditorStore.getState().setDocument(createDocument({ id: 'mask-flip', name: 'MaskFlip', width: 200, height: 200, layers, activeLayerId: layers[0]!.id }));
      useEditorStore.getState().setResourceBridge(makeBridge());
    };

    it('mirrors the mask offset across the flip axis in one History step, and Undo restores it', () => {
      install(masked('plain', true), masked('text', true, { text: createTextContent(40, 20) }), masked('loose', false));

      useEditorStore.getState().flipLayer('plain', 'horizontal');
      expect(offsetOf('plain')).toEqual({ x: -20, y: 10 });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      useEditorStore.getState().flipLayer('plain', 'vertical');
      expect(offsetOf('plain')).toEqual({ x: -20, y: -10 });
      useEditorStore.getState().undo();
      useEditorStore.getState().undo();
      expect(offsetOf('plain')).toEqual({ x: 20, y: 10 });

      useEditorStore.getState().flipLayer('text', 'horizontal');
      expect(offsetOf('text')).toEqual({ x: -20, y: 10 });
      useEditorStore.getState().undo();
      expect(offsetOf('text')).toEqual({ x: 20, y: 10 });

      useEditorStore.getState().flipLayer('loose', 'horizontal');
      expect(offsetOf('loose')).toEqual({ x: 20, y: 10 });
    });

    it.each([['plain', {}], ['text', { text: createTextContent(40, 20) }]] as const)(
      'does not keep an open mask-properties preview when flipping a %s layer', (id, extra) => {
        install(masked(id, true, extra));
        const begun = useEditorStore.getState().beginMaskPropertiesDraft(id);
        if (begun.status !== 'started') throw new Error('draft did not start');
        useEditorStore.getState().previewMaskPropertiesDraft(begun.token, { feather: 12, density: 0.4, inverted: true });

        useEditorStore.getState().flipLayer(id, 'horizontal');
        const after = useEditorStore.getState().document!.layers[0]!.maskProperties;
        expect(after).toEqual({ inverted: false, feather: 0, density: 1, offset: { x: -20, y: 10 } });
      });

    it('turns the mask offset with Rotate Layer and leaves an unlinked mask where it was', () => {
      install(masked('turn', true), masked('loose', false));

      useEditorStore.getState().rotateLayerByDegrees('turn', 90);
      expect(offsetOf('turn')!.x).toBeCloseTo(-10, 9);
      expect(offsetOf('turn')!.y).toBeCloseTo(20, 9);
      useEditorStore.getState().undo();
      expect(offsetOf('turn')).toEqual({ x: 20, y: 10 });

      useEditorStore.getState().rotateLayerByDegrees('loose', 90);
      expect(offsetOf('loose')).toEqual({ x: 20, y: 10 });
    });
  });
});
