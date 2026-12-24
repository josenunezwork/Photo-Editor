import { describe, expect, it, vi } from 'vitest';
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
  pruneUnreferencedLutAssets,
  withLutAsset,
} from './Document';
import { filterLayerTreeTopDown } from '@/lib/layer/layerSearch';
import { createGroupLayer, createLayerStyle, createRasterLayer, createSmartObjectContent, createTextContent, type Layer } from '@/model/Layer';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import {
  cropLayoutFrames,
  flipLayoutFrames,
  layoutFrameColumns,
  normalizeLayoutFrames,
  rotateLayoutFrames90,
  shiftLayoutFramesForCanvas,
} from './LayoutFrame';
import { createLutAsset, cloneLutAssets, isLutAssetId, normalizeStoredLutDocument } from './LutAsset';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { createRasterLayer as createRasterLayer2 } from './Layer';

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

describe('LayoutFrame', () => {
  describe('layout frames', () => {
    it('normalizes frames independently without changing document pixels or dimensions', () => {
      const document = createDocument({
        name: 'Campaign', width: 1200, height: 628,
        layoutFrames: [{ id: 'hero', name: 'Hero', x: -10, y: 30, width: 4000, height: 700, columns: 40, gutter: -3, margin: { top: 90, right: 90, bottom: 90, left: 90 }, safeArea: { top: 80, right: 80, bottom: 80, left: 80 }, visible: true }],
      });
      expect(document.width).toBe(1200);
      expect(document.layoutFrames[0]).toMatchObject({ x: 0, y: 30, width: 1200, height: 598, columns: 24, gutter: 0 });
    });

    it('drops duplicate ids and clamps insets to half the frame', () => {
      const frames = normalizeLayoutFrames([
        { id: 'one', name: 'One', x: 0, y: 0, width: 100, height: 60, columns: 2, gutter: 8, margin: { top: 999, right: 999, bottom: 999, left: 999 }, safeArea: { top: 999, right: 999, bottom: 999, left: 999 }, visible: true },
        { id: 'one', name: 'Duplicate', x: 0, y: 0, width: 100, height: 60, columns: 1, gutter: 0, margin: { top: 0, right: 0, bottom: 0, left: 0 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true },
      ], { w: 100, h: 60 });
      expect(frames).toHaveLength(1);
      expect(frames[0]?.margin).toEqual({ top: 30, right: 50, bottom: 30, left: 50 });
    });

    it('maps frame origins and insets through crop, resize, flips, and quarter turns', () => {
      const frame = { id: 'social', name: 'Social', x: 10, y: 20, width: 80, height: 40, columns: 2, gutter: 10, margin: { top: 1, right: 2, bottom: 3, left: 4 }, safeArea: { top: 5, right: 6, bottom: 7, left: 8 }, visible: true };
      expect(shiftLayoutFramesForCanvas([frame], { x: 5, y: 7 }, { w: 120, h: 100 })[0]).toMatchObject({ x: 15, y: 27 });
      expect(cropLayoutFrames([frame], { x: 5, y: 10, w: 100, h: 80 })[0]).toMatchObject({ x: 5, y: 10 });
      expect(flipLayoutFrames([frame], 'horizontal', { w: 100, h: 80 })[0]).toMatchObject({ x: 10, margin: { left: 2, right: 4 }, safeArea: { left: 6, right: 8 } });
      expect(rotateLayoutFrames90([frame], true, { w: 100, h: 80 })[0]).toMatchObject({ x: 20, y: 10, width: 40, height: 80, margin: { top: 4, right: 1, bottom: 2, left: 3 } });
    });

    it('intersects crop frames, drops outside frames, and exposes positive grid rectangles', () => {
      const frame = { id: 'crop', name: 'Crop', x: 10, y: 10, width: 80, height: 40, columns: 2, gutter: 12, margin: { top: 4, right: 8, bottom: 4, left: 8 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true };
      expect(cropLayoutFrames([frame, { ...frame, id: 'outside', x: 200 }], { x: 20, y: 0, w: 50, h: 50 })).toEqual([expect.objectContaining({ x: 0, y: 10, width: 50, height: 40 })]);
      expect(layoutFrameColumns(normalizeLayoutFrames([frame], { w: 100, h: 100 })[0]!)).toEqual([
        expect.objectContaining({ x: 18, y: 14, width: 26, height: 32 }),
        expect.objectContaining({ x: 56, y: 14, width: 26, height: 32 }),
      ]);
      expect(shiftLayoutFramesForCanvas([{ ...frame, x: 110 }], { x: 0, y: 0 }, { w: 100, h: 50 })).toEqual([]);
    });

    it('keeps every grid rectangle within the exact content rect, including fractional columns', () => {
      const frame = normalizeLayoutFrames([{
        id: 'content', name: 'Content', x: 10, y: 8, width: 31, height: 20, columns: 4, gutter: 7,
        margin: { top: 3, right: 5, bottom: 4, left: 6 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true,
      }], { w: 100, h: 100 })[0]!;
      const columns = layoutFrameColumns(frame);
      const contentLeft = frame.x + frame.margin.left;
      const contentRight = frame.x + frame.width - frame.margin.right;
      const contentTop = frame.y + frame.margin.top;
      const contentBottom = frame.y + frame.height - frame.margin.bottom;
      expect(columns).toHaveLength(frame.columns);
      expect(columns.every((column) => column.x >= contentLeft && column.x + column.width <= contentRight && column.y >= contentTop && column.y + column.height <= contentBottom)).toBe(true);
    });

    it('preserves the exact intersected frame data for crop-history callers', () => {
      const frame = { id: 'history', name: 'History', x: 40, y: 10, width: 30, height: 20, columns: 1, gutter: 0, margin: { top: 1, right: 2, bottom: 3, left: 4 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true };
      expect(cropLayoutFrames([frame], { x: 50, y: 0, w: 20, h: 30 })).toEqual([expect.objectContaining({ x: 0, y: 10, width: 20, height: 20, margin: frame.margin })]);
    });

    it('keeps a 1px content box with 24 columns finite and contained without inventing pixels', () => {
      const frame = normalizeLayoutFrames([{ id: 'narrow', name: 'Narrow', x: 0, y: 0, width: 1, height: 1, columns: 24, gutter: 999, margin: { top: 0, right: 0, bottom: 0, left: 0 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true }], { w: 1, h: 1 })[0]!;
      const columns = layoutFrameColumns(frame);
      expect(columns).toHaveLength(24);
      expect(columns.every((column) => Number.isFinite(column.x) && column.width > 0 && column.x >= 0 && column.x + column.width <= 1 + 1e-9)).toBe(true);
    });
  });
});

describe('LutAsset', () => {
  const createRasterLayer = createRasterLayer2;
describe('document LUT assets', () => {
  it('uses a stable content digest and clones the binary payload', async () => {
    const cube = {
      title: 'Identity', size: 2,
      domainMin: [0, 0, 0] as const,
      domainMax: [1, 1, 1] as const,
      data: new Float32Array(24).fill(0.5),
    };
    const first = await createLutAsset('lut-a', cube);
    const second = await createLutAsset('lut-b', cube);
    expect(first.digest).toBe(second.digest);
    const copy = cloneLutAssets({ [first.id]: first });
    expect(copy[first.id]!.data).not.toBe(first.data);
    expect(copy[first.id]!.data).toEqual(first.data);
    const leaked = first.data;
    leaked[0] = 0;
    expect(first.data[0]).toBe(0.5);
    expect(await createLutAsset('lut-c', { ...cube, data: first.data })).toMatchObject({ digest: first.digest });
  });

  it('refuses a cube the document store would drop, instead of admitting an empty slot', async () => {
    // cloneLutAssets silently skips shapes it cannot hold. Before this guard createLutAsset
    // accepted them, and withLutAsset then stored `undefined` under the id, so the next
    // lutAssetForDigest / documentLutAssetBytes call threw on `asset.digest`.
    const flat = { title: null, size: 2, domainMin: [0, 0, 0] as const, domainMax: [0, 1, 1] as const, data: new Float32Array(24) };
    await expect(createLutAsset('lut-flat', flat)).rejects.toThrow('LUT asset shape is invalid.');
    await expect(createLutAsset('lut-one', { ...flat, size: 1, domainMax: [1, 1, 1] as const, data: new Float32Array(3) })).rejects.toThrow('LUT asset shape is invalid.');

    const document = createDocument({ name: 'LUT', width: 1, height: 1 });
    const handBuilt = { id: 'lut-hand', digest: 'sha256:' + '0'.repeat(64), title: null, size: 2, domainMin: [0, 0, 0] as const, domainMax: [0, 1, 1] as const, data: new Float32Array(24) };
    expect(() => withLutAsset(document, handBuilt)).toThrow('LUT asset shape is invalid.');
  });

  it('reuses a content-addressed LUT instead of retaining a second local id', async () => {
    const cube = { title: null, size: 2, domainMin: [0, 0, 0] as const, domainMax: [1, 1, 1] as const, data: new Float32Array(24).fill(0.25) };
    const first = await createLutAsset('lut-first', cube);
    const second = await createLutAsset('lut-second', cube);
    const document = withLutAsset(createDocument({ name: 'LUT', width: 1, height: 1 }), first);
    const repeated = withLutAsset(document, second);
    expect(repeated).toBe(document);
    expect(Object.keys(repeated.lutAssets)).toEqual(['lut-first']);
  });

  it('binds the input domain into the content digest and snapshots source bytes before awaiting', async () => {
    const data = new Float32Array(24).fill(0.25);
    const first = await createLutAsset('lut-domain-a', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data });
    const second = await createLutAsset('lut-domain-b', { title: null, size: 2, domainMin: [-1, 0, 0], domainMax: [1, 1, 1], data });
    expect(first.digest).not.toBe(second.digest);

    const originalDigest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);
    const source = new Float32Array(24).fill(0.6);
    const spy = vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(async (algorithm, bytes) => {
      source[0] = 0;
      return originalDigest(algorithm, bytes);
    });
    try {
      const captured = await createLutAsset('lut-snapshot', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: source });
      expect(captured.data[0]).toBeCloseTo(0.6, 6);
    } finally {
      spy.mockRestore();
    }
  });

  it.each(['__proto__', 'constructor', 'prototype', '', '../lut'])('rejects prototype or path-like asset ids', (id) => {
    expect(isLutAssetId(id)).toBe(false);
  });

  it('collects assets after the final 3D LUT reference is removed, so repeated import/delete stays bounded', async () => {
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 1, height: 1 });
    let document = createDocument({ name: 'Cycles', width: 1, height: 1, layers: [layer], activeLayerId: layer.id });
    for (let index = 0; index < 16; index += 1) {
      const asset = await createLutAsset('lut-' + index, { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(index / 32) });
      const withAsset = withLutAsset(document, asset);
      const node = createAdjustmentNode('3d-lut'); node.params.assetId = asset.id; node.params.digest = asset.digest;
      document = { ...withAsset, layers: [{ ...layer, effects: [node] }] };
      document = pruneUnreferencedLutAssets({ ...document, layers: [{ ...layer, effects: [] }] });
      expect(Object.keys(document.lutAssets)).toHaveLength(0);
    }
  });

  it('quarantines forged, non-finite, and missing stored LUT references during async recovery admission', async () => {
    const layer = createRasterLayer({ id: 'stored-layer', name: 'Stored', width: 1, height: 1 });
    const asset = await createLutAsset('stored-lut', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(0.4) });
    const node = createAdjustmentNode('3d-lut'); node.params.assetId = asset.id; node.params.digest = asset.digest;
    const forged = { ...asset, data: asset.data }; forged.data[0] = 0.9;
    const finite = await normalizeStoredLutDocument({ ...createDocument({ name: 'Stored', width: 1, height: 1, layers: [{ ...layer, effects: [node] }] }), lutAssets: { [asset.id]: forged } });
    expect(finite.layers[0]!.effects[0]!).toMatchObject({ enabled: false, disabledReason: 'missing-lut-asset' });
    const bad = { ...asset, data: asset.data }; bad.data[0] = Number.NaN;
    const nonfinite = await normalizeStoredLutDocument({ ...finite, lutAssets: { [asset.id]: bad } });
    expect(Object.keys(nonfinite.lutAssets)).toEqual([]);
    const missing = await normalizeStoredLutDocument({ ...finite, lutAssets: undefined });
    expect(missing.layers[0]!.effects[0]!).toMatchObject({ enabled: false, disabledReason: 'missing-lut-asset' });
  });

  it('admits exactly the stored-LUT snapshot that was hashed when the source mutates at the digest await boundary', async () => {
    const asset = await createLutAsset('stored-race', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(0.45) });
    const mutable = { ...asset, data: asset.data };
    const originalDigest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);
    const spy = vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(async (algorithm, bytes) => {
      mutable.data[0] = 0;
      await Promise.resolve();
      return originalDigest(algorithm, bytes);
    });
    try {
      const admitted = await normalizeStoredLutDocument({ ...createDocument({ name: 'Race', width: 1, height: 1 }), lutAssets: { [asset.id]: mutable } });
      expect(admitted.lutAssets[asset.id]!.digest).toBe(asset.digest);
      expect(admitted.lutAssets[asset.id]!.data[0]).toBeCloseTo(0.45, 6);
      expect(mutable.data[0]).toBe(0);
    } finally { spy.mockRestore(); }
  });
});
});
