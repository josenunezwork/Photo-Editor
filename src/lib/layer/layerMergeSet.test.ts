import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';

import { mergeDownMayLookDifferent } from './layerMerge';
import { layerMergeKeyMergesSelection, layerMergeSetDone, layerMergeSetMeta, layersAfterMergeSet, type LayerMergeSetKind } from './layerMergeSet';

const size = { height: 4, width: 4 };
const raster = (id: string, more: Partial<Layer> = {}): Layer => ({ ...createRasterLayer({ ...size, id, name: id }), ...more });
const group = (id: string, more: Partial<Layer> = {}): Layer => ({ ...createGroupLayer({ ...size, id, name: id }), ...more });
const adjustment = (id: string, more: Partial<Layer> = {}): Layer => ({ ...createAdjustmentLayer({ ...size, effects: [], id, name: id }), ...more });
const doc = (...layers: Layer[]) => createDocument({ ...size, id: 'doc', layers, name: 'Doc' });

function merge(layers: Layer[], kind: LayerMergeSetKind, roots: string[] = []) {
  const document = doc(...layers);
  const meta = layerMergeSetMeta(document, kind, roots);
  if (!meta.plan) throw new Error(meta.disabledReason);
  const merged = { ...raster('merged'), ...meta.plan.merged, id: 'merged' };
  return { after: layersAfterMergeSet(document, meta.plan, merged), label: meta.label, plan: meta.plan };
}
const refusal = (layers: Layer[], kind: LayerMergeSetKind, roots: string[] = []) => layerMergeSetMeta(doc(...layers), kind, roots).disabledReason;
const ids = (layers: readonly Layer[]) => layers.map((layer) => layer.id);

describe('Merge Visible', () => {
  it('keeps hidden layers in their place, around the merged one', () => {
    const { after, plan } = merge([raster('low', { visible: false }), raster('a'), raster('mid', { visible: false }), raster('b')], 'visible');
    expect(ids(after)).toEqual(['low', 'merged', 'mid']);
    expect(plan.mergedCount).toBe(2);
  });

  it('keeps a group only while it still holds a hidden layer', () => {
    const layers = [raster('a'), group('g'), raster('in', { parentId: 'g' }), raster('off', { parentId: 'g', visible: false }), group('h'), raster('x', { parentId: 'h' })];
    expect(ids(merge(layers, 'visible').after)).toEqual(['merged', 'g', 'off']);
  });

  it('releases a hidden clipped layer whose base was merged, unless the merged layer is its base now', () => {
    const clipped = (id: string) => raster(id, { clipToBelow: true, visible: false });
    const { after } = merge([raster('a'), clipped('on-a'), raster('b')], 'visible');
    expect(after.map((layer) => [layer.id, layer.clipToBelow])).toEqual([['merged', false], ['on-a', true]]);
    const other = merge([raster('a'), raster('off', { visible: false }), raster('b'), clipped('on-b')], 'visible').after;
    expect(other.map((layer) => [layer.id, layer.clipToBelow])).toEqual([['merged', false], ['off', false], ['on-b', false]]);
  });

  it('refuses one visible layer, and a locked one by name', () => {
    expect(refusal([raster('a'), raster('b', { visible: false })], 'visible')).toBe('Show at least two layers first');
    expect(refusal([raster('a', { locked: true }), raster('b')], 'visible')).toBe('Unlock “a” first');
    expect(refusal([raster('a'), raster('b'), raster('c', { locked: true, visible: false })], 'visible')).toBeUndefined();
  });
});

describe('Merge Down', () => {
  it('has two clipped layers compared, as Merge Layers does: over a see-through base one covers less than two', () => {
    const [base, low, top] = [raster('base'), raster('low', { clipToBelow: true, opacity: 0.6 }), raster('top', { clipToBelow: true, opacity: 0.6 })];
    expect(mergeDownMayLookDifferent(doc(base, low, top), top, low)).toBe(true);
    expect(mergeDownMayLookDifferent(doc(base, low), low, base)).toBe(false);
  });
});

describe('Merge Layers', () => {
  it('takes the topmost place and keeps the rest of the stack', () => {
    const { after, plan } = merge([raster('a'), raster('b'), raster('c'), raster('d')], 'selected', ['a', 'c']);
    expect(ids(after)).toEqual(['b', 'merged', 'd']);
    expect(plan.mayLookDifferent).toBe(true);
  });

  it('says nothing about plain neighbors, and names hidden layers it left out', () => {
    expect(merge([raster('under'), raster('a'), raster('b', { opacity: 0.4 })], 'selected', ['a', 'b']).plan.mayLookDifferent).toBe(false);
    const { label, plan } = merge([raster('a'), raster('b', { visible: false }), raster('c')], 'selected', ['a', 'b', 'c']);
    expect(layerMergeSetDone(label, plan, false)).toBe('Merged 2 layers. 1 hidden layer was left out.');
    expect(layerMergeSetDone('Merge Group', { ...plan, leftOut: 0 }, true)).toBe('Merged the group. The photo looks different, because they mixed with layers that were not merged.');
  });

  it('keeps a base’s blending when everything else is clipped to it', () => {
    const { plan } = merge([raster('under'), raster('base', { blendMode: 'multiply', opacity: 0.5 }), raster('on', { clipToBelow: true })], 'selected', ['base', 'on']);
    expect(plan.merged).toMatchObject({ blendMode: 'multiply', clipToBelow: false, opacity: 0.5 });
    expect(plan.readTarget.layers.map((layer) => [layer.blendMode, layer.opacity, layer.clipToBelow])).toEqual([['normal', 1, false], ['normal', 1, true]]);
    expect(plan.mayLookDifferent).toBe(false);
  });

  it('stays clipped when every layer was clipped to the same base', () => {
    const { after, plan } = merge([raster('base'), raster('x', { clipToBelow: true }), raster('y', { clipToBelow: true })], 'selected', ['x', 'y']);
    expect(plan.merged.clipToBelow).toBe(true);
    expect(plan.readTarget.layers.every((layer) => !layer.clipToBelow)).toBe(true);
    expect(ids(after)).toEqual(['base', 'merged']);
  });

  it('goes above another base’s clipping run instead of taking it over', () => {
    const layers = [raster('a'), raster('base'), raster('x', { clipToBelow: true }), raster('y', { clipToBelow: true }), raster('top')];
    expect(ids(merge(layers, 'selected', ['a', 'x']).after)).toEqual(['base', 'y', 'merged', 'top']);
  });

  it('merges a group with its own opacity and blend mode, inside its parent', () => {
    const layers = [group('outer'), group('g', { blendMode: 'screen', opacity: 0.6, parentId: 'outer' }), raster('in', { parentId: 'g' }), raster('in2', { parentId: 'g' })];
    const { after, label, plan } = merge(layers, 'selected', ['g']);
    expect(label).toBe('Merge Group');
    expect(ids(after)).toEqual(['outer', 'merged']);
    expect(plan.merged).toMatchObject({ blendMode: 'screen', name: 'g', opacity: 0.6, parentId: 'outer' });
    expect(plan.readTarget.layers[0]).toMatchObject({ blendMode: 'normal', opacity: 1, parentId: null });
  });

  it('warns when a pass-through group’s blending or an adjustment reached layers outside it', () => {
    const inside = [raster('under'), group('g'), raster('in', { blendMode: 'multiply', parentId: 'g' })];
    expect(merge(inside, 'selected', ['g']).plan.mayLookDifferent).toBe(true);
    expect(merge(inside.slice(1), 'selected', ['g']).plan.mayLookDifferent).toBe(false);
    // Faded and masked pass-through groups still see layers below them; a transformed one stays isolated.
    expect(merge([raster('under'), group('g', { opacity: 0.5, hasMask: true, maskEnabled: true }), raster('in', { blendMode: 'multiply', parentId: 'g' })], 'selected', ['g']).plan.mayLookDifferent).toBe(true);
    expect(merge([raster('under'), group('g', { opacity: 0.5, hasMask: true, maskEnabled: true }), raster('in', { parentId: 'g' })], 'selected', ['g']).plan.mayLookDifferent).toBe(false);
    expect(merge([raster('under'), group('g', { offset: { x: 2, y: 0 } }), raster('in', { blendMode: 'multiply', parentId: 'g' })], 'selected', ['g']).plan.mayLookDifferent).toBe(false);
    expect(merge([raster('under'), raster('a'), adjustment('tone')], 'selected', ['a', 'tone']).plan.mayLookDifferent).toBe(true);
    expect(merge([raster('a'), adjustment('tone')], 'selected', ['a', 'tone']).plan.mayLookDifferent).toBe(false);
  });

  it('refuses what has no single result', () => {
    const layers = [raster('a'), group('g'), raster('in', { parentId: 'g' }), adjustment('t1'), adjustment('t2'), raster('off', { visible: false }), group('none')];
    expect(refusal(layers, 'selected', ['a'])).toBe('Select two or more layers, or a group, first');
    expect(refusal(layers, 'selected', ['a', 'in'])).toBe('Select layers in the same group first');
    expect(refusal(layers, 'selected', ['t1', 't2'])).toBe('Select a layer with pixels too');
    expect(refusal(layers, 'selected', ['none'])).toBe('The group is empty');
    expect(refusal([...layers, raster('off2', { visible: false })], 'selected', ['off', 'off2'])).toBe('Show at least one of these layers first');
  });
});

it('gives the merge key to the selection only for several layers or a group', () => {
  const document = doc(raster('a'), raster('b'), group('g'));
  expect(layerMergeKeyMergesSelection(document, ['a'])).toBe(false);
  expect(layerMergeKeyMergesSelection(document, ['a', 'b'])).toBe(true);
  expect(layerMergeKeyMergesSelection(document, ['g'])).toBe(true);
});
