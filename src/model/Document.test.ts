import { describe, expect, it } from 'vitest';
import {
  addLayer,
  bumpRevision,
  createBlankDocument,
  createDocument,
  flattenLayerTreeTopDown,
  getLayerAndDescendantIds,
  getLayerChildren,
  getLayerDepth,
  reorderLayer,
  replaceLayers,
  setDocumentActiveLayer,
  setDocumentSelection,
  updateLayer,
} from './Document';
import { filterLayerTreeTopDown } from '@/lib/layer/layerSearch';
import { createGroupLayer, createLayerStyle, createRasterLayer, createSmartObjectContent, createTextContent, type Layer } from '@/model/Layer';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

const raster = (name: string, parentId: string | null = null): Layer =>
  createRasterLayer({ name, width: 10, height: 10, parentId });

const group = (name: string, parentId: string | null = null): Layer =>
  createGroupLayer({ name, width: 10, height: 10, parentId });

function effect(type: AdjustmentNode['type']): AdjustmentNode {
  return {
    enabled: true,
    id: 'effect-' + type,
    params: {},
    type,
  };
}

describe('createDocument', () => {
  it('builds a document with the supplied shape and defaults', () => {
    const doc = createDocument({ name: 'My Doc', width: 800, height: 600 });
    expect(doc.name).toBe('My Doc');
    expect(doc.width).toBe(800);
    expect(doc.height).toBe(600);
    expect(doc.dpi).toBe(72);
    expect(doc.guides).toEqual([]);
    expect(doc.annotations).toEqual([]);
    expect(doc.layers).toEqual([]);
    expect(doc.selection).toBeNull();
    expect(doc.revision).toBe(1);
    expect(typeof doc.id).toBe('string');
    expect(doc.id.length).toBeGreaterThan(0);
  });

  it('respects an explicit id and dpi', () => {
    const doc = createDocument({ id: 'fixed-id', name: 'x', width: 1, height: 1, dpi: 300 });
    expect(doc.id).toBe('fixed-id');
    expect(doc.dpi).toBe(300);
  });

  it('preserves supplied guides without sharing the caller array', () => {
    const guides = [{ id: 'guide-1', orientation: 'vertical' as const, position: 240 }];
    const doc = createDocument({ name: 'x', width: 800, height: 600, guides });

    expect(doc.guides).toEqual(guides);
    expect(doc.guides).not.toBe(guides);
  });

  it('preserves supplied annotations without sharing the caller array', () => {
    const annotations = [{ id: 'annotation-1', x: 240, y: 180, text: 'Review the highlight', createdAt: 123 }];
    const doc = createDocument({ name: 'x', width: 800, height: 600, annotations });

    expect(doc.annotations).toEqual(annotations);
    expect(doc.annotations).not.toBe(annotations);
  });

  it('defaults activeLayerId to the topmost (last) layer when layers are given', () => {
    const a = raster('a');
    const b = raster('b');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a, b] });
    expect(doc.activeLayerId).toBe(b.id);
  });

  it('defaults activeLayerId to null when there are no layers', () => {
    const doc = createDocument({ name: 'x', width: 1, height: 1 });
    expect(doc.activeLayerId).toBeNull();
  });

  it('honors an explicit activeLayerId (including null)', () => {
    const a = raster('a');
    const b = raster('b');
    expect(
      createDocument({ name: 'x', width: 1, height: 1, layers: [a, b], activeLayerId: a.id }).activeLayerId,
    ).toBe(a.id);
    expect(
      createDocument({ name: 'x', width: 1, height: 1, layers: [a, b], activeLayerId: null }).activeLayerId,
    ).toBeNull();
  });

  it('migrates legacy raster layers that predate canonical source dimensions', () => {
    const current = createRasterLayer({ id: 'legacy', name: 'Legacy', width: 640, height: 360 });
    const { sourceSize: _sourceSize, ...legacy } = current;
    const doc = createDocument({
      name: 'Legacy project',
      width: 640,
      height: 360,
      layers: [legacy as Layer],
    });

    expect(doc.layers[0]?.size).toEqual({ w: 640, h: 360 });
    expect(doc.layers[0]?.sourceSize).toEqual({ w: 640, h: 360 });
  });
});

describe('createBlankDocument', () => {
  it('creates a single Background raster layer that is active', () => {
    const doc = createBlankDocument(320, 240);
    expect(doc.name).toBe('Untitled');
    expect(doc.layers).toHaveLength(1);
    const bg = doc.layers[0];
    expect(bg.name).toBe('Background');
    expect(bg.type).toBe('raster');
    expect(bg.size).toEqual({ w: 320, h: 240 });
    expect(doc.activeLayerId).toBe(bg.id);
    expect(doc.width).toBe(320);
    expect(doc.height).toBe(240);
    expect(doc.revision).toBe(1);
  });

  it('uses the provided name', () => {
    expect(createBlankDocument(1, 1, 'Sketch').name).toBe('Sketch');
  });

  it('produces independent layer ids across calls', () => {
    const a = createBlankDocument(1, 1);
    const b = createBlankDocument(1, 1);
    expect(a.layers[0].id).not.toBe(b.layers[0].id);
    expect(a.id).not.toBe(b.id);
  });
});

describe('bumpRevision', () => {
  it('increments revision and returns a new object without mutating the input', () => {
    const doc = createDocument({ name: 'x', width: 1, height: 1 });
    const next = bumpRevision(doc);
    expect(next.revision).toBe(2);
    expect(doc.revision).toBe(1);
    expect(next).not.toBe(doc);
  });
});

describe('addLayer', () => {
  it('appends the layer, makes it active, and bumps the revision', () => {
    const doc = createBlankDocument(10, 10);
    const baseRev = doc.revision;
    const layer = raster('Layer 2');
    const next = addLayer(doc, layer);

    expect(next.layers).toHaveLength(2);
    expect(next.layers[next.layers.length - 1]).toBe(layer);
    expect(next.activeLayerId).toBe(layer.id);
    expect(next.revision).toBe(baseRev + 1);
  });

  it('does not mutate the original document or its layer array', () => {
    const doc = createBlankDocument(10, 10);
    const originalLayers = doc.layers;
    addLayer(doc, raster('Layer 2'));
    expect(doc.layers).toBe(originalLayers);
    expect(doc.layers).toHaveLength(1);
  });
});

describe('replaceLayers', () => {
  it('swaps the layer array and bumps the revision', () => {
    const doc = createBlankDocument(10, 10);
    const a = raster('a');
    const b = raster('b');
    const next = replaceLayers(doc, [a, b]);
    expect(next.layers).toEqual([a, b]);
    expect(next.revision).toBe(doc.revision + 1);
  });

  it('keeps the requested activeLayerId when it still exists', () => {
    const doc = createBlankDocument(10, 10);
    const a = raster('a');
    const b = raster('b');
    const next = replaceLayers(doc, [a, b], a.id);
    expect(next.activeLayerId).toBe(a.id);
  });

  it('falls back to the topmost layer when the active id is gone', () => {
    const doc = createBlankDocument(10, 10);
    const a = raster('a');
    const b = raster('b');
    const next = replaceLayers(doc, [a, b], 'missing-id');
    expect(next.activeLayerId).toBe(b.id);
  });

  it('falls back to the topmost layer when the active id is null but layers exist', () => {
    const doc = createBlankDocument(10, 10);
    const a = raster('a');
    const b = raster('b');
    const next = replaceLayers(doc, [a, b], null);
    expect(next.activeLayerId).toBe(b.id);
  });

  it('sets activeLayerId to null when the new layer list is empty', () => {
    const doc = createBlankDocument(10, 10);
    const next = replaceLayers(doc, []);
    expect(next.activeLayerId).toBeNull();
  });

  it('does not mutate the original document', () => {
    const doc = createBlankDocument(10, 10);
    const beforeRev = doc.revision;
    replaceLayers(doc, [raster('a')]);
    expect(doc.revision).toBe(beforeRev);
    expect(doc.layers).toHaveLength(1);
  });
});

describe('updateLayer', () => {
  it('applies the updater only to the target layer', () => {
    const a = raster('a');
    const b = raster('b');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a, b] });
    const next = updateLayer(doc, a.id, (layer) => ({ ...layer, name: 'renamed' }));

    expect(next.layers[0].name).toBe('renamed');
    // untouched layer is the SAME reference (only target changes)
    expect(next.layers[1]).toBe(b);
  });

  it('produces a new layer object for the target without mutating the input layer', () => {
    const a = raster('a');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a] });
    const next = updateLayer(doc, a.id, (layer) => ({ ...layer, opacity: 0.5 }));

    expect(next.layers[0]).not.toBe(a);
    expect(next.layers[0].opacity).toBe(0.5);
    expect(a.opacity).toBe(1); // original untouched
  });

  it('bumps the revision when a layer is actually changed', () => {
    const a = raster('a');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a] });
    const next = updateLayer(doc, a.id, (layer) => ({ ...layer, name: 'z' }));
    expect(next.revision).toBe(doc.revision + 1);
  });

  it('preserves the current activeLayerId', () => {
    const a = raster('a');
    const b = raster('b');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a, b], activeLayerId: a.id });
    const next = updateLayer(doc, b.id, (layer) => ({ ...layer, name: 'z' }));
    expect(next.activeLayerId).toBe(a.id);
  });

  it('returns the SAME document (no-op) when the target id is not found', () => {
    const a = raster('a');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a] });
    const next = updateLayer(doc, 'missing', (layer) => ({ ...layer, name: 'z' }));
    expect(next).toBe(doc);
    expect(next.revision).toBe(doc.revision);
  });
});

describe('getLayerAndDescendantIds', () => {
  it('returns just the id itself for a leaf layer', () => {
    const a = raster('a');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a] });
    expect(getLayerAndDescendantIds(doc, a.id)).toEqual(new Set([a.id]));
  });

  it('collects direct and nested descendants of a group', () => {
    const g = group('g');
    const child = raster('child', g.id);
    const innerGroup = group('inner', g.id);
    const grandchild = raster('grandchild', innerGroup.id);
    const outside = raster('outside');
    const doc = createDocument({
      name: 'x',
      width: 1,
      height: 1,
      layers: [g, child, innerGroup, grandchild, outside],
    });

    const ids = getLayerAndDescendantIds(doc, g.id);
    expect(ids).toEqual(new Set([g.id, child.id, innerGroup.id, grandchild.id]));
    expect(ids.has(outside.id)).toBe(false);
  });

  it('includes an id with no matching layer (operates purely on parentId links)', () => {
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [] });
    expect(getLayerAndDescendantIds(doc, 'ghost')).toEqual(new Set(['ghost']));
  });
});

describe('getLayerDepth', () => {
  it('reports 0 for a top-level layer', () => {
    const a = raster('a');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a] });
    expect(getLayerDepth(doc, a)).toBe(0);
  });

  it('counts nesting depth through the parent chain', () => {
    const g = group('g');
    const inner = group('inner', g.id);
    const leaf = raster('leaf', inner.id);
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [g, inner, leaf] });
    expect(getLayerDepth(doc, leaf)).toBe(2);
    expect(getLayerDepth(doc, inner)).toBe(1);
  });

  it('stops counting when a parent id is dangling', () => {
    const orphan = raster('orphan', 'no-such-parent');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [orphan] });
    expect(getLayerDepth(doc, orphan)).toBe(0);
  });

  it('terminates instead of hanging on a self-referencing parent chain', () => {
    // A hand-edited project could smuggle a self-parent past import; the parentage
    // guard normally re-roots it, but getLayerDepth must not spin even if handed a
    // raw cyclic document directly.
    const selfParent = createGroupLayer({ id: 'loop', name: 'Loop', width: 1, height: 1, parentId: 'loop' });
    const doc = { ...createDocument({ name: 'x', width: 1, height: 1, layers: [] }), layers: [selfParent] };
    expect(getLayerDepth(doc, selfParent)).toBe(0);
  });

  it('terminates instead of hanging on a mutual parent cycle', () => {
    const a = createGroupLayer({ id: 'a', name: 'A', width: 1, height: 1, parentId: 'b' });
    const b = createGroupLayer({ id: 'b', name: 'B', width: 1, height: 1, parentId: 'a' });
    const doc = { ...createDocument({ name: 'x', width: 1, height: 1, layers: [] }), layers: [a, b] };
    expect(getLayerDepth(doc, a)).toBe(1);
    expect(getLayerDepth(doc, b)).toBe(1);
  });
});

describe('getLayerChildren', () => {
  it('returns top-level layers for a null parent', () => {
    const a = raster('a');
    const g = group('g');
    const child = raster('child', g.id);
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a, g, child] });
    expect(getLayerChildren(doc, null)).toEqual([a, g]);
  });

  it('returns only the direct children of a parent', () => {
    const g = group('g');
    const child = raster('child', g.id);
    const inner = group('inner', g.id);
    const grandchild = raster('grandchild', inner.id);
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [g, child, inner, grandchild] });
    expect(getLayerChildren(doc, g.id)).toEqual([child, inner]);
    expect(getLayerChildren(doc, inner.id)).toEqual([grandchild]);
  });
});

describe('flattenLayerTreeTopDown', () => {
  it('emits top-level layers in reverse array order (topmost first)', () => {
    const a = raster('a');
    const b = raster('b');
    const c = raster('c');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a, b, c] });
    expect(flattenLayerTreeTopDown(doc).map((l) => l.id)).toEqual([c.id, b.id, a.id]);
  });

  it('descends into expanded groups but skips collapsed groups', () => {
    const expanded = createGroupLayer({ name: 'open', width: 1, height: 1, collapsed: false });
    const expandedChild = raster('open-child', expanded.id);
    const collapsed = createGroupLayer({ name: 'closed', width: 1, height: 1, collapsed: true });
    const collapsedChild = raster('closed-child', collapsed.id);
    const doc = createDocument({
      name: 'x',
      width: 1,
      height: 1,
      layers: [expanded, expandedChild, collapsed, collapsedChild],
    });

    const flat = flattenLayerTreeTopDown(doc).map((l) => l.id);
    // closed group is on top (last in array), then open group with its child
    expect(flat).toEqual([collapsed.id, expanded.id, expandedChild.id]);
    expect(flat).not.toContain(collapsedChild.id);
  });

  it('bounds recursion instead of hanging on a cyclic parent chain', () => {
    // Hand-built cyclic document (bypassing createDocument's parentage guard) to
    // prove the visited-set bounds each layer to a single emit.
    const root = createGroupLayer({ id: 'root', name: 'Root', width: 1, height: 1, collapsed: false });
    const loop = createGroupLayer({ id: 'loop', name: 'Loop', width: 1, height: 1, collapsed: false, parentId: 'root' });
    const childOfLoop = createGroupLayer({ id: 'child', name: 'Child', width: 1, height: 1, collapsed: false, parentId: 'loop' });
    // childOfLoop is also (incorrectly) a parent of loop, forming a cycle.
    const cyclicLoop = { ...loop, parentId: 'child' };
    const doc = {
      ...createDocument({ name: 'x', width: 1, height: 1, layers: [] }),
      layers: [root, cyclicLoop, childOfLoop],
    };

    const flat = flattenLayerTreeTopDown(doc).map((l) => l.id);
    // Every layer appears at most once; recursion terminates.
    expect(new Set(flat).size).toBe(flat.length);
    expect(flat).toContain('root');
  });
});

describe('filterLayerTreeTopDown', () => {
  it('returns the normal visible tree for an empty query', () => {
    const expanded = createGroupLayer({ name: 'open', width: 1, height: 1, collapsed: false });
    const expandedChild = raster('open-child', expanded.id);
    const collapsed = createGroupLayer({ name: 'closed', width: 1, height: 1, collapsed: true });
    const collapsedChild = raster('closed-child', collapsed.id);
    const doc = createDocument({
      name: 'x',
      width: 1,
      height: 1,
      layers: [expanded, expandedChild, collapsed, collapsedChild],
    });

    const result = filterLayerTreeTopDown(doc, '  ');

    expect(result.layers.map((l) => l.id)).toEqual(flattenLayerTreeTopDown(doc).map((l) => l.id));
    expect(result.matchingLayerIds.size).toBe(0);
  });

  it('includes collapsed-group matches with their ancestors', () => {
    const base = raster('Background');
    const groupLayer = createGroupLayer({ name: 'Retouch', width: 1, height: 1, collapsed: true });
    const child = raster('Dodge pass', groupLayer.id);
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [base, groupLayer, child] });

    const result = filterLayerTreeTopDown(doc, 'dodge');

    expect(result.layers.map((l) => l.id)).toEqual([groupLayer.id, child.id]);
    expect(result.matchingLayerIds).toEqual(new Set([child.id]));
  });

  it('finds a Smart Object by kind without matching plain raster layers', () => {
    const plain = raster('Background');
    const placed = createRasterLayer({ name: 'Placed art', width: 10, height: 10 });
    placed.smartObject = createSmartObjectContent('hero.psd');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [plain, placed] });

    const result = filterLayerTreeTopDown(doc, 'smart');

    expect(result.layers.map((l) => l.id)).toEqual([placed.id]);
    expect(result.matchingLayerIds).toEqual(new Set([placed.id]));
    expect(filterLayerTreeTopDown(doc, 'linked').matchingLayerIds).toEqual(new Set([placed.id]));
  });

  it('includes descendants when a group name matches', () => {
    const groupLayer = createGroupLayer({ name: 'Retouch Stack', width: 1, height: 1, collapsed: true });
    const high = raster('Highlights', groupLayer.id);
    const low = raster('Shadows', groupLayer.id);
    const unrelated = raster('Background');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [unrelated, groupLayer, high, low] });

    const result = filterLayerTreeTopDown(doc, 'retouch');

    expect(result.layers.map((l) => l.id)).toEqual([groupLayer.id, low.id, high.id]);
    expect(result.matchingLayerIds).toEqual(new Set([groupLayer.id]));
  });

  it('filters by color label while preserving ancestor context', () => {
    const base = raster('Background');
    const groupLayer = createGroupLayer({ name: 'Retouch', width: 1, height: 1, collapsed: true });
    const dodge = createRasterLayer({ name: 'Dodge pass', width: 10, height: 10, parentId: groupLayer.id, colorLabel: 'blue' });
    const burn = raster('Burn pass', groupLayer.id);
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [base, groupLayer, dodge, burn] });

    const result = filterLayerTreeTopDown(doc, { colorLabel: 'blue' });

    expect(result.layers.map((l) => l.id)).toEqual([groupLayer.id, dodge.id]);
    expect(result.matchingLayerIds).toEqual(new Set([dodge.id]));
    expect(result.colorLabel).toBe('blue');
  });

  it('combines name and color filters for direct matches', () => {
    const redDodge = createRasterLayer({ name: 'Dodge pass', width: 10, height: 10, colorLabel: 'red' });
    const blueDodge = createRasterLayer({ name: 'Dodge pass', width: 10, height: 10, colorLabel: 'blue' });
    const blueBurn = createRasterLayer({ name: 'Burn pass', width: 10, height: 10, colorLabel: 'blue' });
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [redDodge, blueDodge, blueBurn] });

    const result = filterLayerTreeTopDown(doc, { query: 'dodge', colorLabel: 'blue' });

    expect(result.layers.map((l) => l.id)).toEqual([blueDodge.id]);
    expect(result.matchingLayerIds).toEqual(new Set([blueDodge.id]));
  });

  it('matches layer state, blend mode, mask, and label metadata', () => {
    const searchable = createRasterLayer({
      blendMode: 'multiply',
      colorLabel: 'gray',
      hasMask: true,
      height: 10,
      locked: true,
      maskEnabled: false,
      name: 'Retouch pass',
      visible: false,
      width: 10,
    });
    const plain = raster('Background');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [plain, searchable] });

    for (const query of ['multiply', 'mask', 'mask off', 'locked', 'hidden', 'grey']) {
      const result = filterLayerTreeTopDown(doc, query);

      expect(result.layers.map((l) => l.id)).toEqual([searchable.id]);
      expect(result.matchingLayerIds).toEqual(new Set([searchable.id]));
    }
  });

  it('matches live effects and layer styles by readable names and fx terms', () => {
    const filtered = raster('Filtered look');
    filtered.effects = [effect('color-temperature')];
    filtered.styles = [createLayerStyle('drop-shadow'), createLayerStyle('outer-glow')];
    const disabledStyles = raster('Paused style stack');
    disabledStyles.styles = [createLayerStyle('outer-glow')];
    disabledStyles.styles[0].enabled = false;
    const plain = raster('Background');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [plain, filtered, disabledStyles] });

    expect(filterLayerTreeTopDown(doc, 'color-temperature').matchingLayerIds).toEqual(new Set([filtered.id]));
    expect(filterLayerTreeTopDown(doc, 'color temperature').matchingLayerIds).toEqual(new Set([filtered.id]));
    expect(filterLayerTreeTopDown(doc, 'drop shadow').matchingLayerIds).toEqual(new Set([filtered.id]));
    expect(filterLayerTreeTopDown(doc, 'fx').matchingLayerIds).toEqual(new Set([filtered.id, disabledStyles.id]));
    expect(filterLayerTreeTopDown(doc, '1 fx').matchingLayerIds).toEqual(new Set([filtered.id]));
    expect(filterLayerTreeTopDown(doc, '2 styles').matchingLayerIds).toEqual(new Set([filtered.id]));
    expect(filterLayerTreeTopDown(doc, 'styles off').matchingLayerIds).toEqual(new Set([disabledStyles.id]));
  });

  it('matches text layer content and typography metadata', () => {
    const textLayer = raster('Copy block');
    textLayer.text = {
      ...createTextContent(320, 180),
      bold: true,
      content: 'Summer Sale Headline',
      fontFamily: 'Inter',
      italic: true,
    };
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [raster('Background'), textLayer] });

    expect(filterLayerTreeTopDown(doc, 'summer sale').matchingLayerIds).toEqual(new Set([textLayer.id]));
    expect(filterLayerTreeTopDown(doc, 'typography').matchingLayerIds).toEqual(new Set([textLayer.id]));
    expect(filterLayerTreeTopDown(doc, 'italic').matchingLayerIds).toEqual(new Set([textLayer.id]));
  });

  it('matches group compositing chips and behavior terms', () => {
    const passThrough = createGroupLayer({ name: 'Backdrop group', width: 1, height: 1 });
    const isolatedPassThrough = createGroupLayer({
      name: 'Dimmed group',
      opacity: 0.5,
      width: 1,
      height: 1,
    });
    const normalGroup = createGroupLayer({
      blendMode: 'normal',
      name: 'Normal group',
      width: 1,
      height: 1,
    });
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [passThrough, isolatedPassThrough, normalGroup] });

    expect(filterLayerTreeTopDown(doc, 'pass through').matchingLayerIds).toEqual(new Set([passThrough.id, isolatedPassThrough.id]));
    expect(filterLayerTreeTopDown(doc, 'backdrop').matchingLayerIds).toEqual(new Set([passThrough.id]));
    expect(filterLayerTreeTopDown(doc, 'isolated').matchingLayerIds).toEqual(new Set([normalGroup.id, isolatedPassThrough.id]));
  });

  it('matches group direct-child count chips', () => {
    const outer = group('Design stack');
    const hero = raster('Hero card', outer.id);
    const inner = group('Badge group', outer.id);
    const badge = raster('Badge shine', inner.id);
    const background = raster('Background');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [background, outer, hero, inner, badge] });

    expect(filterLayerTreeTopDown(doc, '2 children').matchingLayerIds).toEqual(new Set([outer.id]));
    expect(filterLayerTreeTopDown(doc, '2 layers').matchingLayerIds).toEqual(new Set([outer.id]));
    expect(filterLayerTreeTopDown(doc, '1 child').matchingLayerIds).toEqual(new Set([inner.id]));
  });
});

describe('reorderLayer', () => {
  it('moves a layer to a new index', () => {
    const a = raster('a');
    const b = raster('b');
    const c = raster('c');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a, b, c] });
    const next = reorderLayer(doc, a.id, 2);
    expect(next.layers.map((l) => l.id)).toEqual([b.id, c.id, a.id]);
    expect(next.revision).toBe(doc.revision + 1);
  });

  it('clamps a too-large target index to the end', () => {
    const a = raster('a');
    const b = raster('b');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a, b] });
    const next = reorderLayer(doc, a.id, 99);
    expect(next.layers.map((l) => l.id)).toEqual([b.id, a.id]);
  });

  it('clamps a negative target index to the start', () => {
    const a = raster('a');
    const b = raster('b');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a, b] });
    const next = reorderLayer(doc, b.id, -5);
    expect(next.layers.map((l) => l.id)).toEqual([b.id, a.id]);
  });

  it('returns the SAME document (no-op) when the layer id is unknown', () => {
    const a = raster('a');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a] });
    const next = reorderLayer(doc, 'missing', 0);
    expect(next).toBe(doc);
    expect(next.revision).toBe(doc.revision);
  });

  it('does not mutate the original layer array', () => {
    const a = raster('a');
    const b = raster('b');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a, b] });
    reorderLayer(doc, a.id, 1);
    expect(doc.layers.map((l) => l.id)).toEqual([a.id, b.id]);
  });
});

describe('setDocumentActiveLayer', () => {
  it('preserves the document identity when selecting the already active layer', () => {
    const layer = raster('active');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [layer], activeLayerId: layer.id });
    expect(setDocumentActiveLayer(doc, layer.id)).toBe(doc);
  });

  it('sets the active layer when the id exists', () => {
    const a = raster('a');
    const b = raster('b');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a, b], activeLayerId: a.id });
    const next = setDocumentActiveLayer(doc, b.id);
    expect(next.activeLayerId).toBe(b.id);
  });

  it('does NOT bump the revision (active layer is view-state, not a mutation)', () => {
    const a = raster('a');
    const b = raster('b');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a, b], activeLayerId: a.id });
    const next = setDocumentActiveLayer(doc, b.id);
    expect(next.revision).toBe(doc.revision);
  });

  it('returns the SAME document (no-op) when the id is unknown', () => {
    const a = raster('a');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a], activeLayerId: a.id });
    const next = setDocumentActiveLayer(doc, 'missing');
    expect(next).toBe(doc);
    expect(next.activeLayerId).toBe(a.id);
  });

  it('does not mutate the original document', () => {
    const a = raster('a');
    const b = raster('b');
    const doc = createDocument({ name: 'x', width: 1, height: 1, layers: [a, b], activeLayerId: a.id });
    setDocumentActiveLayer(doc, b.id);
    expect(doc.activeLayerId).toBe(a.id);
  });
});

describe('setDocumentSelection', () => {
  it('sets a selection and bumps the revision', () => {
    const doc = createBlankDocument(10, 10);
    const selection = { x: 0, y: 0, width: 5, height: 5 } as unknown as NonNullable<
      ReturnType<typeof setDocumentSelection>['selection']
    >;
    const next = setDocumentSelection(doc, selection);
    expect(next.selection).toBe(selection);
    expect(next.revision).toBe(doc.revision + 1);
  });

  it('clears the selection and still bumps the revision', () => {
    const doc = createBlankDocument(10, 10);
    const next = setDocumentSelection(doc, null);
    expect(next.selection).toBeNull();
    expect(next.revision).toBe(doc.revision + 1);
  });

  it('does not mutate the original document', () => {
    const doc = createBlankDocument(10, 10);
    const beforeRev = doc.revision;
    setDocumentSelection(doc, null);
    expect(doc.revision).toBe(beforeRev);
  });
});
