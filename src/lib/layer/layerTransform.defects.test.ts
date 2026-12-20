import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import { projectLayerAlignment } from '@/lib/layer/layerAlignment';
import { maskGeometry } from '@/lib/layer/maskProperties';
import { createDocument } from '@/model/Document';
import {
  activeLayerOf,
  createGroupLayer,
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

  it('keeps an unlinked mask stationary in document space on setLayerOffset, setLayerPosition, and Undo', () => {
    const layer: Layer = {
      ...createRasterLayer({ id: 'l1', name: 'Masked', width: 40, height: 40, offset: { x: 20, y: 30 } }),
      hasMask: true,
      maskLinked: false,
      maskProperties: { offset: { x: 5, y: -5 } },
    };
    const doc = createDocument({ id: 'd1', name: 'Mask', width: 200, height: 200, layers: [layer], activeLayerId: 'l1' });
    useEditorStore.getState().setDocument(doc);
    const initialMaskPos = maskGeometry(layer).offset;

    useEditorStore.getState().setLayerOffset('l1', { x: 60, y: 50 });
    const afterMove = activeLayerOf(useEditorStore.getState().document)!;
    expect(afterMove.offset).toEqual({ x: 60, y: 50 });
    expect(maskGeometry(afterMove).offset).toEqual(initialMaskPos);

    useEditorStore.getState().setLayerPosition('l1', 'x', 90);
    const afterPos = activeLayerOf(useEditorStore.getState().document)!;
    expect(afterPos.offset).toEqual({ x: 90, y: 50 });
    expect(maskGeometry(afterPos).offset).toEqual(initialMaskPos);

    useEditorStore.getState().undo();
    useEditorStore.getState().undo();
    expect(activeLayerOf(useEditorStore.getState().document)).toEqual(layer);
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

  it('silently ignores group layers and locked layers across placement and transform actions', () => {
    const group = createGroupLayer({ id: 'g1', name: 'Group', width: 100, height: 100 });
    const locked = { ...createRasterLayer({ id: 'r1', name: 'Locked', width: 40, height: 40, parentId: 'g1' }), locked: true };
    const doc = createDocument({ id: 'd1', name: 'Guards', width: 100, height: 100, layers: [group, locked], activeLayerId: 'g1' });
    useEditorStore.getState().setDocument(doc);
    const flipSpy = vi.fn();
    useEditorStore.getState().setResourceBridge(makeBridge({ flipLayer: flipSpy }));

    for (const id of ['g1', 'r1']) {
      useEditorStore.getState().setLayerOffset(id, { x: 10, y: 10 });
      useEditorStore.getState().setLayerSize(id, { w: 60, h: 60 });
      useEditorStore.getState().rotateLayerByDegrees(id, 45);
      useEditorStore.getState().alignLayer(id, 'right');
      useEditorStore.getState().fitLayerToBounds(id);
      useEditorStore.getState().resetLayerTransform(id);
      useEditorStore.getState().flipLayer(id, 'horizontal');
    }

    expect(useEditorStore.getState().document).toBe(doc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(flipSpy).not.toHaveBeenCalled();
  });

  it.fails(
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

  it.fails(
    'DEFECT: alignLayer aligns stale stored offset/size instead of visible bounds for a 90-degree rotated layer (layerAlign.ts:95-101)',
    () => {
      // 100x20 layer rotated 90 deg CW (visually 20x100) aligned left & top to a 200x200 canvas.
      const rotated = createRasterLayer({ id: 'rot', name: 'Rotated', width: 100, height: 20, offset: { x: 50, y: 80 }, rotation: Math.PI / 2 });
      const doc = createDocument({ id: 'd', name: 'AlignRot', width: 200, height: 200, layers: [rotated], activeLayerId: 'rot' });
      useEditorStore.getState().setDocument(doc);

      useEditorStore.getState().alignLayer('rot', 'left', 'canvas');
      useEditorStore.getState().alignLayer('rot', 'top', 'canvas');
      const alignedRot = useEditorStore.getState().document!.layers[0]!;
      expect(layerDocumentBounds(alignedRot).x).toBeCloseTo(0, 6);
      expect(layerDocumentBounds(alignedRot).y).toBeCloseTo(0, 6);
    },
  );

  it.fails(
    'DEFECT: alignLayer aligns stale stored offset/size instead of visible quad bounds for a Free-Transform quad layer (layerAlign.ts:95-101)',
    () => {
      // 100x100 layer scaled via Free Transform quad to 60x60 at (20, 20) while stored offset=(0,0), size=(100,100).
      const quad: LayerQuad = {
        corners: [{ x: 20, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 80 }, { x: 20, y: 80 }],
      };
      const warped: Layer = {
        ...createRasterLayer({ id: 'quad', name: 'Quad', width: 100, height: 100, offset: { x: 0, y: 0 } }),
        quad,
      };
      const doc = createDocument({ id: 'd', name: 'AlignQuad', width: 200, height: 200, layers: [warped], activeLayerId: 'quad' });
      useEditorStore.getState().setDocument(doc);

      useEditorStore.getState().alignLayer('quad', 'left', 'canvas');
      const alignedQuad = useEditorStore.getState().document!.layers[0]!;
      expect(layerDocumentBounds(alignedQuad).x).toBeCloseTo(0, 6);
    },
  );

  it.fails(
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

  it.fails(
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

  it.fails(
    'DEFECT: resizeCanvas accepts NaN width/height because Math.max(1, Math.round(NaN)) is NaN, corrupting document dimensions in History (editorStore.ts:5313-5314)',
    () => {
      const layer = createRasterLayer({ id: 'l1', name: 'Base', width: 100, height: 50 });
      const doc = createDocument({ id: 'nan-doc', name: 'NaN', width: 100, height: 50, layers: [layer], activeLayerId: 'l1' });
      useEditorStore.getState().setDocument(doc);
      const token = useEditorStore.getState().acquireDocumentIsolation('nan-doc');
      try {
        useEditorStore.getState().resizeCanvas(Number.NaN, 50, 'center', { isolationToken: token });
        const after = useEditorStore.getState().document!;
        expect(Number.isSafeInteger(after.width)).toBe(true);
        expect(after.width).toBe(100);
        expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      } finally {
        useEditorStore.getState().releaseDocumentIsolation(token, () => true);
      }
    },
  );

  it.fails(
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

  it.fails(
    'DEFECT: flipLayer on a rotated raster layer flips raw source bytes without negating layer.rotation, flipping along the wrong visual axis (editorStore.ts:5813-5832)',
    () => {
      const rotated = createRasterLayer({ id: 'r1', name: 'Rotated', width: 80, height: 40, offset: { x: 10, y: 30 }, rotation: Math.PI / 4 });
      const doc = createDocument({ id: 'flip-rot', name: 'RotFlip', width: 100, height: 100, layers: [rotated], activeLayerId: 'r1' });
      useEditorStore.getState().setDocument(doc);
      useEditorStore.getState().setResourceBridge(makeBridge());

      useEditorStore.getState().flipLayer('r1', 'horizontal');
      const after = activeLayerOf(useEditorStore.getState().document)!;
      // Conjugation F_x * R(theta) = R(-theta) * F_x: physically flipping source pixels horizontally requires negating residual rotation so the layer flips horizontally on canvas.
      expect(after.rotation).toBeCloseTo(-Math.PI / 4, 10);
    },
  );

  it.fails(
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

  it.fails(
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
        maskProperties: { offset: { x: 15, y: 0 } },
      };
      const doc = createDocument({ id: 'crop-mask', name: 'CropMask', width: 100, height: 80, layers: [displacedMaskLayer], activeLayerId: 'm1' });
      useEditorStore.getState().setDocument(doc);
      useEditorStore.getState().setResourceBridge(bridge);

      // Mask sits at document x = -20 + 15 = -5, so cropping to canvas x >= 0 must cut at mask x = 5 (not 20) and clear the baked offset.
      useEditorStore.getState().cropLayerToBounds('m1', 'canvas');
      const maskResample = resamples.find((entry) => entry.layerId === 'm1' && entry.kind === 'mask');
      expect(maskResample?.rect.x).toBe(5);
      expect(useEditorStore.getState().document!.layers[0]!.maskProperties?.offset).toBeUndefined();
    },
  );
});
