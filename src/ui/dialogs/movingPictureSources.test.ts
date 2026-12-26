import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';

import { buildLayerStageDocuments } from './movingPictureSources';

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
});
