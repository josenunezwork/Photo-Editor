import { describe, expect, it } from 'vitest';

import { getLayerChildren, getLayerDepth, type Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

import { layerDropLineRowId, layerRowBlockingAncestorName, layerRowChildCount, layerRowDepth, layerTreeRowIndex } from './layerTreeIndex';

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

function group(id: string, parentId: string | null, overrides: Partial<Layer> = {}): Layer {
  return { ...layer(id, parentId, 'group'), name: id, ...overrides } as Layer;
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

  it('names the nearest hidden ancestor group for every layer beneath it', () => {
    const document = documentWith([
      layer('loose', null),
      group('outer', null, { name: 'Portrait', visible: false }),
      layer('direct', 'outer'),
      group('inner', 'outer', { name: 'Retouch' }),
      layer('nested', 'inner'),
    ]);

    const index = layerTreeRowIndex(document);

    expect(layerRowBlockingAncestorName(index, 'loose')).toBeNull();
    expect(layerRowBlockingAncestorName(index, 'outer')).toBeNull();
    expect(layerRowBlockingAncestorName(index, 'direct')).toBe('Portrait');
    expect(layerRowBlockingAncestorName(index, 'inner')).toBe('Portrait');
    expect(layerRowBlockingAncestorName(index, 'nested')).toBe('Portrait');
  });

  it('treats a zero-opacity group exactly as the compositor does', () => {
    const index = layerTreeRowIndex(documentWith([
      group('faded', null, { name: 'Faded', opacity: 0 }),
      layer('child', 'faded'),
      group('dim', null, { name: 'Dim', opacity: 0.01 }),
      layer('dim-child', 'dim'),
    ]));

    expect(layerRowBlockingAncestorName(index, 'child')).toBe('Faded');
    expect(layerRowBlockingAncestorName(index, 'dim-child')).toBeNull();
  });

  it('names the nearest blocker, not the outermost one', () => {
    const index = layerTreeRowIndex(documentWith([
      group('outer', null, { name: 'Outer', visible: false }),
      group('inner', 'outer', { name: 'Inner', visible: false }),
      layer('leaf', 'inner'),
    ]));

    expect(layerRowBlockingAncestorName(index, 'leaf')).toBe('Inner');
  });

  it('records no blocker for a visible group, an unknown id or a null document', () => {
    const index = layerTreeRowIndex(documentWith([
      group('shown', null, { name: 'Shown' }),
      layer('child', 'shown'),
    ]));

    expect(index.blockingAncestorNameById.size).toBe(0);
    expect(layerRowBlockingAncestorName(index, 'nope')).toBeNull();
    expect(layerRowBlockingAncestorName(layerTreeRowIndex(null), 'child')).toBeNull();
  });

  it('does not let a hidden non-group ancestor block its children', () => {
    // Only a group entry is skipped whole; a hidden raster layer composites
    // nothing of its own but carries no children the compositor would drop.
    const index = layerTreeRowIndex(documentWith([
      { ...layer('odd-parent', null), visible: false } as Layer,
      layer('child', 'odd-parent'),
    ]));

    expect(layerRowBlockingAncestorName(index, 'child')).toBeNull();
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

describe('layerDropLineRowId', () => {
  // The panel's order, top down: an open group, its two layers (one nested deeper), then a layer beneath it.
  const rows = [layer('group', null, 'group'), layer('inner', 'group', 'group'), layer('leaf', 'inner'), layer('base', null)];
  const index = layerTreeRowIndex({ layers: rows } as unknown as Document);

  it('draws "below an open group" under everything in the group', () => {
    expect(layerDropLineRowId(rows, index, 'group', 'below')).toBe('leaf');
    expect(layerDropLineRowId(rows, index, 'inner', 'below')).toBe('leaf');
  });

  it('keeps every other drop on the row under the pointer, a closed group included', () => {
    expect(layerDropLineRowId(rows, index, 'group', 'above')).toBe('group');
    expect(layerDropLineRowId(rows, index, 'group', 'inside')).toBe('group');
    expect(layerDropLineRowId(rows, index, 'base', 'below')).toBe('base');
    expect(layerDropLineRowId([rows[0]!, rows[3]!], index, 'group', 'below')).toBe('group');
  });
});
