import { describe, expect, it } from 'vitest';

import { getLayerChildren, getLayerDepth, type Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

import { layerRowChildCount, layerRowDepth, layerTreeRowIndex } from './layerTreeIndex';

function layer(id: string, parentId: string | null, type: Layer['type'] = 'raster'): Layer {
  return {
    id,
    name: id,
    type,
    parentId,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    offset: { x: 0, y: 0 },
    size: { w: 8, h: 8 },
    rotation: 0,
    effects: [],
    styles: [],
    hasMask: false,
    maskEnabled: true,
    collapsed: false,
    clipToBelow: false,
    colorLabel: 'none',
  } as unknown as Layer;
}

function documentWith(layers: Layer[]): Document {
  return { id: 'doc', revision: 1, width: 8, height: 8, layers, activeLayerId: layers[0]?.id ?? null } as unknown as Document;
}

/** Asserts the index agrees with the per-row helpers it replaces, layer by layer. */
function expectParity(document: Document): void {
  const index = layerTreeRowIndex(document);

  for (const candidate of document.layers) {
    expect(layerRowDepth(index, candidate.id)).toBe(getLayerDepth(document, candidate));
    expect(layerRowChildCount(index, candidate.id)).toBe(getLayerChildren(document, candidate.id).length);
  }
}

describe('layerTreeRowIndex', () => {
  it('matches getLayerDepth and getLayerChildren on a nested stack', () => {
    const document = documentWith([
      layer('a', null),
      layer('group', null, 'group'),
      layer('b', 'group'),
      layer('inner', 'group', 'group'),
      layer('c', 'inner'),
      layer('d', 'inner'),
    ]);

    expectParity(document);

    const index = layerTreeRowIndex(document);
    expect(layerRowDepth(index, 'a')).toBe(0);
    expect(layerRowDepth(index, 'b')).toBe(1);
    expect(layerRowDepth(index, 'c')).toBe(2);
    expect(layerRowChildCount(index, 'group')).toBe(2);
    expect(layerRowChildCount(index, 'inner')).toBe(2);
    expect(layerRowChildCount(index, 'a')).toBe(0);
  });

  it('stops at a dangling parent, like the walk it replaces', () => {
    const document = documentWith([layer('orphan', 'missing-group'), layer('child', 'orphan')]);

    expectParity(document);
    expect(layerRowDepth(layerTreeRowIndex(document), 'orphan')).toBe(0);
    expect(layerRowDepth(layerTreeRowIndex(document), 'child')).toBe(1);
  });

  it('terminates on a self-referencing parentId', () => {
    const document = documentWith([layer('loop', 'loop')]);

    expectParity(document);
    expect(layerRowDepth(layerTreeRowIndex(document), 'loop')).toBe(0);
  });

  it('terminates on a mutually cyclic parentId pair', () => {
    const document = documentWith([layer('x', 'y'), layer('y', 'x')]);

    expectParity(document);
  });

  it('returns zeroes for unknown ids and for a null document', () => {
    const empty = layerTreeRowIndex(null);

    expect(layerRowDepth(empty, 'nope')).toBe(0);
    expect(layerRowChildCount(empty, 'nope')).toBe(0);
    expect(layerRowDepth(layerTreeRowIndex(documentWith([layer('a', null)])), 'nope')).toBe(0);
  });

  it('stays linear where the per-row helpers were quadratic', () => {
    // 2,000 layers: the replaced helpers ran a full-stack scan per row.
    const layers = [layer('root', null, 'group')];

    for (let index = 0; index < 2_000; index += 1) {
      layers.push(layer('leaf-' + index.toString(), 'root'));
    }

    const document = documentWith(layers);
    const built = layerTreeRowIndex(document);

    expect(layerRowChildCount(built, 'root')).toBe(2_000);
    expect(layerRowDepth(built, 'leaf-1999')).toBe(1);
  });
});
