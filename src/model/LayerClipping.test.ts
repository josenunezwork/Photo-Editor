import { describe, expect, it } from 'vitest';

import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer } from './Layer';
import {
  buildLayerSequence,
  canLayerClipToBelow,
  clippingBaseForLayer,
  insertionIndexAboveClippingRun,
  normalizeLayerClipping,
  normalizeLayerParentage,
} from './LayerClipping';

function raster(id: string, parentId: string | null = null, clipToBelow = false): Layer {
  return createRasterLayer({ id, name: id, width: 10, height: 10, parentId, clipToBelow });
}

function group(id: string, parentId: string | null = null): Layer {
  return createGroupLayer({ id, name: id, width: 10, height: 10, parentId });
}

function adjustment(id: string, parentId: string | null = null, clipToBelow = false): Layer {
  return createAdjustmentLayer({ id, name: id, width: 10, height: 10, effects: [], parentId, clipToBelow });
}

describe('normalizeLayerClipping', () => {
  it('keeps a same-parent clipping chain anchored to its raster base', () => {
    const base = raster('base');
    const color = raster('color', null, true);
    const grade = adjustment('grade', null, true);
    const normalized = normalizeLayerClipping([base, color, grade]);

    expect(normalized.map((layer) => layer.clipToBelow)).toEqual([false, true, true]);
    expect(normalized[2]?.adjustmentScope).toBe('clipping-base');
    expect(clippingBaseForLayer(normalized, color.id)).toBe(normalized[0]);
    expect(clippingBaseForLayer(normalized, grade.id)).toBe(normalized[0]);
  });

  it('releases a first sibling clip and a chain above an adjustment without source alpha', () => {
    const orphan = raster('orphan', null, true);
    const adjustmentBase = adjustment('adjustment-base');
    const aboveAdjustment = raster('above-adjustment', null, true);
    const normalized = normalizeLayerClipping([orphan, adjustmentBase, aboveAdjustment]);

    expect(normalized.map((layer) => layer.clipToBelow)).toEqual([false, false, false]);
    expect(canLayerClipToBelow(normalized, orphan.id)).toBe(false);
    expect(canLayerClipToBelow(normalized, aboveAdjustment.id)).toBe(false);
  });

  it('does not cross parent boundaries while resolving a clipping base', () => {
    const group = createGroupLayer({ id: 'group', name: 'group', width: 10, height: 10 });
    const rootBase = raster('root-base');
    const firstChild = raster('first-child', group.id, true);
    const childBase = raster('child-base', group.id);
    const clippedChild = raster('clipped-child', group.id, true);
    const normalized = normalizeLayerClipping([rootBase, group, firstChild, childBase, clippedChild]);

    expect(normalized[2]?.clipToBelow).toBe(false);
    expect(normalized[4]?.clipToBelow).toBe(true);
    expect(clippingBaseForLayer(normalized, clippedChild.id)?.id).toBe(childBase.id);
  });

  it('keeps group scope only inside a real parent group', () => {
    const group = createGroupLayer({ id: 'group', name: 'group', width: 10, height: 10 });
    const valid = createAdjustmentLayer({
      id: 'valid',
      name: 'valid',
      width: 10,
      height: 10,
      effects: [],
      parentId: group.id,
      adjustmentScope: 'group',
    });
    const root = createAdjustmentLayer({
      id: 'root',
      name: 'root',
      width: 10,
      height: 10,
      effects: [],
      adjustmentScope: 'group',
    });
    const missing = createAdjustmentLayer({
      id: 'missing',
      name: 'missing',
      width: 10,
      height: 10,
      effects: [],
      parentId: 'missing-group',
      adjustmentScope: 'group',
    });
    const normalized = normalizeLayerClipping([group, valid, root, missing]);

    expect(normalized.find((layer) => layer.id === valid.id)?.adjustmentScope).toBe('group');
    expect(normalized.find((layer) => layer.id === root.id)?.adjustmentScope).toBe('backdrop');
    expect(normalized.find((layer) => layer.id === missing.id)?.adjustmentScope).toBe('backdrop');
  });

  it('fills backward-compatible defaults on layer records missing the new fields', () => {
    const legacy = createRasterLayer({ id: 'legacy', name: 'legacy', width: 10, height: 10 });
    delete (legacy as Partial<Layer>).clipToBelow;
    delete (legacy as Partial<Layer>).adjustmentScope;

    expect(normalizeLayerClipping([legacy])[0]).toMatchObject({
      adjustmentScope: 'backdrop',
      clipToBelow: false,
    });
  });
});

describe('normalizeLayerParentage', () => {
  it('preserves a valid nested group hierarchy', () => {
    const outer = group('outer');
    const inner = group('inner', 'outer');
    const leaf = raster('leaf', 'inner');
    const normalized = normalizeLayerParentage([outer, inner, leaf]);

    expect(normalized.map((layer) => layer.parentId)).toEqual([null, 'outer', 'inner']);
  });

  it('re-roots a layer parented to a missing id', () => {
    const orphan = raster('orphan', 'ghost');
    expect(normalizeLayerParentage([orphan])[0]?.parentId).toBeNull();
  });

  it('re-roots a layer parented to a non-group layer', () => {
    const base = raster('base');
    const child = raster('child', 'base');
    const normalized = normalizeLayerParentage([base, child]);

    expect(normalized[1]?.parentId).toBeNull();
  });

  it('re-roots a self-referencing parent', () => {
    const selfParent = group('loop', 'loop');
    expect(normalizeLayerParentage([selfParent])[0]?.parentId).toBeNull();
  });

  it('re-roots both members of a mutual parent cycle', () => {
    const a = group('a', 'b');
    const b = group('b', 'a');
    const normalized = normalizeLayerParentage([a, b]);

    expect(normalized.map((layer) => layer.parentId)).toEqual([null, null]);
  });
});

describe('buildLayerSequence', () => {
  it('emits one clipping run followed by ordinary stack entries', () => {
    const layers = normalizeLayerClipping([
      raster('background'),
      raster('base'),
      raster('color', null, true),
      adjustment('grade', null, true),
      raster('top'),
    ]);
    const sequence = buildLayerSequence(layers);

    expect(sequence.map((entry) => entry.kind)).toEqual(['layer', 'clipping-run', 'layer']);
    expect(sequence[1]).toMatchObject({
      kind: 'clipping-run',
      base: { id: 'base' },
      clipped: [{ id: 'color' }, { id: 'grade' }],
    });
  });
});


describe('insertionIndexAboveClippingRun', () => {
  it('finds the run end across a clipped group and its descendants', () => {
    const base = raster('base');
    const clippedGroup = { ...group('clipped-group'), clipToBelow: true };
    const child = raster('child', clippedGroup.id);
    const tail = raster('tail', null, true);
    const next = raster('next');
    const layers = [base, clippedGroup, child, tail, next];
    for (const id of [base.id, clippedGroup.id, tail.id]) {
      expect(insertionIndexAboveClippingRun(layers, id, null)).toBe(4);
    }
    // A new layer made while the group is active goes to the top of that group, above `child`.
    expect(insertionIndexAboveClippingRun(layers, clippedGroup.id, clippedGroup.id)).toBe(3);
  });

  it('puts a layer made while a group is active above every child of that group', () => {
    const folder = group('folder');
    const lower = raster('lower', folder.id);
    const nested = group('nested', folder.id);
    const nestedChild = raster('nested-child', nested.id);
    const upper = raster('upper', folder.id);
    const after = raster('after');
    expect(insertionIndexAboveClippingRun([folder, lower, nested, nestedChild, upper, after], folder.id, folder.id)).toBe(5);
    // Children stored after an unrelated root layer still sit below the new layer.
    const scattered = [folder, lower, after, upper];
    expect(insertionIndexAboveClippingRun(scattered, folder.id, folder.id)).toBe(4);
    // An empty group takes the new layer right after itself.
    expect(insertionIndexAboveClippingRun([folder, after], folder.id, folder.id)).toBe(1);
  });

  it('stays within the destination parent when its last run has a group subtree', () => {
    const parent = group('parent');
    const base = raster('base', parent.id);
    const clippedGroup = { ...group('clip', parent.id), clipToBelow: true };
    const child = raster('child', clippedGroup.id);
    const unrelated = raster('root-after');
    const layers = [parent, base, clippedGroup, child, unrelated];
    expect(insertionIndexAboveClippingRun(layers, base.id, parent.id)).toBe(4);
    expect(insertionIndexAboveClippingRun(layers, clippedGroup.id, parent.id)).toBe(4);
    expect(insertionIndexAboveClippingRun(layers, 'missing', parent.id)).toBe(layers.length);
  });
});
