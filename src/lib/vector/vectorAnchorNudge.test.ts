import { describe, expect, it } from 'vitest';

import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import type { VectorContent } from '@/model/VectorContent';

import { anchorAt } from './vectorPathEdit';
import { nudgeVectorAnchorInDocument } from './vectorAnchorNudge';

const content: VectorContent = {
  shapes: [{
    id: 'shape',
    fill: { alpha: 1, color: '#000000', enabled: true },
    path: { subpaths: [{ anchors: [{ x: 10, y: 10 }], closed: false }] },
    stroke: { alpha: 1, color: '#000000', enabled: false, width: 1 },
  }],
};
const ref = { anchorIndex: 0, shapeIndex: 0, subpathIndex: 0 };

function geometry(patch: Partial<Layer>): Layer {
  return {
    id: 'vector',
    name: 'Vector',
    offset: { x: 0, y: 0 },
    opacity: 1,
    rotation: 0,
    size: { h: 20, w: 20 },
    sourceSize: { h: 20, w: 20 },
    type: 'shape',
    vector: content,
    visible: true,
    ...patch,
  } as Layer;
}

describe('nudgeVectorAnchorInDocument', () => {
  it.each([
    ['scaled', geometry({ size: { h: 40, w: 40 } })],
    ['rotated', geometry({ rotation: Math.PI / 2 })],
    ['quad', geometry({ quad: { corners: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }] } })],
  ])('moves one document pixel on a %s layer', (_name, layer) => {
    const before = sourceToDocumentPoint(layer, anchorAt(content, ref)!);
    const next = nudgeVectorAnchorInDocument(content, layer, ref, { x: 1, y: 0 });
    const after = sourceToDocumentPoint(layer, anchorAt(next!, ref)!);

    expect(after.x).toBeCloseTo(before.x + 1, 8);
    expect(after.y).toBeCloseTo(before.y, 8);
  });
});
