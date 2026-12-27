import { describe, expect, it } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { rectPathWithRadius } from '@/lib/vector/rectCorners';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createVectorFill, createVectorStroke, validateVectorContent } from '@/model/VectorContent';

import { buildLayerStageDocuments, canCompareBeforeAfter, captureMovingPictureSources } from './movingPictureSources';

describe('buildLayerStageDocuments', () => {
  it('builds bottom-to-top cumulative layer stages only when at least two visible layers exist', () => {
    const oneLayer = createDocument({
      name: 'single',
      width: 400,
      height: 300,
      layers: [createRasterLayer({ name: 'Photo', width: 400, height: 300 })],
    });
    expect(buildLayerStageDocuments(oneLayer)).toHaveLength(0);

    const threeLayers = createDocument({
      name: 'layered',
      width: 400,
      height: 300,
      layers: [
        createRasterLayer({ name: 'Bottom', width: 400, height: 300 }),
        createRasterLayer({ name: 'Hidden', width: 400, height: 300, visible: false }),
        createRasterLayer({ name: 'Middle', width: 400, height: 300 }),
        createRasterLayer({ name: 'Top', width: 400, height: 300 }),
      ],
    });
    const stages = buildLayerStageDocuments(threeLayers);
    expect(stages).toHaveLength(3);
    expect(stages[0]!.layers.filter((l) => l.visible).map((l) => l.name)).toEqual(['Bottom']);
    expect(stages[1]!.layers.filter((l) => l.visible).map((l) => l.name)).toEqual(['Bottom', 'Middle']);
    expect(stages[2]!.layers.filter((l) => l.visible).map((l) => l.name)).toEqual(['Bottom', 'Middle', 'Top']);
  });

  it('ignores visible children inside hidden or zero-opacity subgroups', () => {
    const outer = createGroupLayer({ name: 'Outer', width: 200, height: 200, visible: true });
    const visibleChild = createRasterLayer({ name: 'VisibleChild', width: 200, height: 200, parentId: outer.id });
    const hiddenInner = createGroupLayer({ name: 'Inner', width: 200, height: 200, visible: false, parentId: outer.id });
    const childInHidden = createRasterLayer({ name: 'ChildInHidden', width: 200, height: 200, visible: true, parentId: hiddenInner.id });
    const zeroOpacityInner = createGroupLayer({ name: 'ZeroOpacity', width: 200, height: 200, visible: true, opacity: 0, parentId: outer.id });
    const childInZero = createRasterLayer({ name: 'ChildInZero', width: 200, height: 200, visible: true, parentId: zeroOpacityInner.id });

    const doc = createDocument({
      name: 'nested',
      width: 200,
      height: 200,
      layers: [outer, visibleChild, hiddenInner, childInHidden, zeroOpacityInner, childInZero],
    });
    expect(buildLayerStageDocuments(doc)).toHaveLength(0);
  });

  it('groups clipped siblings with their base layer inside a single top-level group', () => {
    const group = createGroupLayer({ name: 'Collage', width: 400, height: 400 });
    const frame1 = createRasterLayer({ name: 'Frame 1', width: 400, height: 400, parentId: group.id });
    const photo1 = { ...createRasterLayer({ name: 'Photo 1', width: 400, height: 400, parentId: group.id }), clipToBelow: true };
    const frame2 = createRasterLayer({ name: 'Frame 2', width: 400, height: 400, parentId: group.id });
    const photo2 = { ...createRasterLayer({ name: 'Photo 2', width: 400, height: 400, parentId: group.id }), clipToBelow: true };

    const twoSteps = createDocument({
      name: 'grouped-collage',
      width: 400,
      height: 400,
      layers: [group, frame1, photo1, frame2, photo2],
    });
    const stages = buildLayerStageDocuments(twoSteps);
    expect(stages).toHaveLength(2);
    expect(stages[0]!.layers.filter((l) => l.visible).map((l) => l.name)).toEqual(['Collage', 'Frame 1', 'Photo 1']);
    expect(stages[1]!.layers.filter((l) => l.visible).map((l) => l.name)).toEqual(['Collage', 'Frame 1', 'Photo 1', 'Frame 2', 'Photo 2']);

    const oneStep = createDocument({
      name: 'grouped-single-clipped',
      width: 400,
      height: 400,
      layers: [group, frame1, photo1],
    });
    expect(buildLayerStageDocuments(oneStep)).toHaveLength(0);
  });
});

describe('canCompareBeforeAfter', () => {
  it('refuses a vector backdrop as a Before frame while allowing a multi-layer raster stack', () => {
    const vector = validateVectorContent({
      shapes: [{
        id: 'bg-rect',
        path: rectPathWithRadius({ x: 0, y: 0, w: 400, h: 400, radius: 0 }, 0),
        fill: createVectorFill({ color: '#ffffff' }),
        stroke: createVectorStroke(),
      }],
    })!;
    const backdropDoc = createDocument({
      name: 'collage-like',
      width: 400,
      height: 400,
      layers: [
        { ...createRasterLayer({ name: 'Background Color', width: 400, height: 400 }), vector },
        createRasterLayer({ name: 'Frame 1', width: 400, height: 400 }),
        { ...createRasterLayer({ name: 'Photo 1', width: 400, height: 400 }), clipToBelow: true },
      ],
    });
    expect(canCompareBeforeAfter(backdropDoc)).toBe(false);
    // Clipped photo stays grouped with its frame in Built up stages.
    const stages = buildLayerStageDocuments(backdropDoc);
    expect(stages).toHaveLength(2);
    expect(stages[1]!.layers.filter((l) => l.visible).map((l) => l.name)).toEqual(['Background Color', 'Frame 1', 'Photo 1']);

    const rasterStack = createDocument({
      name: 'layered-photo',
      width: 400,
      height: 400,
      layers: [
        createRasterLayer({ name: 'Base Photo', width: 400, height: 400 }),
        createRasterLayer({ name: 'Retouch', width: 400, height: 400 }),
      ],
    });
    expect(canCompareBeforeAfter(rasterStack)).toBe(true);
  });
});

describe('captureMovingPictureSources', () => {
  it('reads the stages as large as a reused, larger finished picture', async () => {
    const doc = createDocument({
      name: 'layered',
      width: 400,
      height: 400,
      layers: [
        createRasterLayer({ name: 'Bottom', width: 400, height: 400 }),
        createRasterLayer({ name: 'Top', width: 400, height: 400 }),
      ],
    });
    const compositor = {
      captureCompositeSampleAsync: (_: unknown, edge: number) => Promise.resolve({
        width: edge, height: edge, data: new Uint8ClampedArray(edge * edge * 4).fill(255),
      }),
    } as unknown as Compositor;
    const capture = { compositor, document: doc, undoStack: [], includeBefore: false, signal: new AbortController().signal };
    const zoomed = await captureMovingPictureSources({ ...capture, maxEdge: 112, includeStages: false });
    const builtUp = await captureMovingPictureSources({ ...capture, maxEdge: 100, includeStages: true, existing: zoomed });
    expect(builtUp!.stages.map((stage) => stage.width)).toEqual([112, 112]);
  });
});
