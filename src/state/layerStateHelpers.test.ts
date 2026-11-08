import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument, flattenLayerTreeTopDown } from '@/model/Document';
import { createGroupLayer, createRasterLayer, findLayerById } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { createVectorFill, createVectorStroke } from '@/model/VectorContent';

import { useEditorStore } from './editorStore';
import { expandAncestorGroups, insertLayer, parentForNewLayer, reorderLayerSet } from './layerStateHelpers';

function collapsedStack() {
  const background = createRasterLayer({ height: 40, id: 'background', name: 'Background', width: 40 });
  const outer = createGroupLayer({ collapsed: true, height: 40, id: 'outer', name: 'Outer group', width: 40 });
  const inner = createGroupLayer({ collapsed: true, height: 40, id: 'inner', name: 'Inner group', parentId: 'outer', width: 40 });
  const child = createRasterLayer({ height: 40, id: 'child', name: 'Child', parentId: 'inner', width: 40 });

  return createDocument({
    activeLayerId: 'inner',
    height: 40,
    layers: [background, outer, inner, child],
    name: 'Collapsed stack',
    width: 40,
  });
}

function rowIds(document: ReturnType<typeof collapsedStack>): string[] {
  return flattenLayerTreeTopDown(document).map((layer) => layer.id);
}

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null });
});

describe('expandAncestorGroups', () => {
  it('opens the destination group and every collapsed group above it', () => {
    const layers = expandAncestorGroups(collapsedStack().layers, 'inner');

    expect(findLayerById(layers, 'inner')?.collapsed).toBe(false);
    expect(findLayerById(layers, 'outer')?.collapsed).toBe(false);
  });

  it('leaves an unrelated collapsed group closed', () => {
    const document = collapsedStack();
    const sibling = createGroupLayer({ collapsed: true, height: 40, id: 'sibling', name: 'Sibling group', width: 40 });
    const layers = expandAncestorGroups([...document.layers, sibling], 'inner');

    expect(findLayerById(layers, 'sibling')?.collapsed).toBe(true);
  });

  it('keeps every entry identical when nothing above the destination is collapsed', () => {
    const document = collapsedStack();
    const opened = expandAncestorGroups(document.layers, 'inner');
    const again = expandAncestorGroups(opened, 'inner');

    expect(again).not.toBe(opened);
    expect(again.every((layer, index) => layer === opened[index])).toBe(true);
  });

  it('returns the stack unchanged for a root destination and survives a cyclic parent chain', () => {
    const document = collapsedStack();

    expect(expandAncestorGroups(document.layers, null).every((layer, index) => layer === document.layers[index])).toBe(true);

    const loopA = createGroupLayer({ collapsed: true, height: 40, id: 'loop-a', name: 'Loop A', parentId: 'loop-b', width: 40 });
    const loopB = createGroupLayer({ collapsed: true, height: 40, id: 'loop-b', name: 'Loop B', parentId: 'loop-a', width: 40 });
    const looped = expandAncestorGroups([loopA, loopB], 'loop-a');

    expect(findLayerById(looped, 'loop-a')?.collapsed).toBe(false);
    expect(findLayerById(looped, 'loop-b')?.collapsed).toBe(false);
  });
});

describe('insertLayer into a collapsed group', () => {
  it('gives the new layer a row instead of hiding it inside a closed folder', () => {
    const document = collapsedStack();
    const added = createRasterLayer({ height: 40, id: 'added', name: 'Added', parentId: parentForNewLayer(document), width: 40 });
    const next = insertLayer(document, added, document.layers.length);

    expect(next.activeLayerId).toBe('added');
    expect(rowIds(next)).toContain('added');
    expect(findLayerById(next.layers, 'inner')?.collapsed).toBe(false);
    expect(findLayerById(next.layers, 'outer')?.collapsed).toBe(false);
  });
});

describe('reorderLayerSet into a collapsed group', () => {
  it('opens the destination so the dropped layer keeps a row', () => {
    const document = collapsedStack();
    const next = reorderLayerSet(document, ['background'], 'inner', 'inside');

    expect(findLayerById(next.layers, 'background')?.parentId).toBe('inner');
    expect(findLayerById(next.layers, 'inner')?.collapsed).toBe(false);
    expect(findLayerById(next.layers, 'outer')?.collapsed).toBe(false);
    expect(rowIds(next)).toContain('background');
  });

  it('still refuses a drop that changes nothing', () => {
    const document = collapsedStack();

    expect(reorderLayerSet(document, ['inner'], 'inner', 'inside')).toBe(document);
    expect(reorderLayerSet(document, ['outer'], 'child', 'inside')).toBe(document);
  });
});

describe('adding into a collapsed group through the editor store', () => {
  it('records exactly one history entry for Add Layer and leaves the destination open', () => {
    useEditorStore.getState().setDocument(collapsedStack());
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    useEditorStore.getState().addLayer({ name: 'Added' });

    const state = useEditorStore.getState();
    const document = state.document;

    expect(document).not.toBeNull();
    expect(state.history.undoStack).toHaveLength(1);
    expect(state.history.undoStack[0]?.label).toBe('Add layer');
    expect(findLayerById(document!.layers, 'inner')?.collapsed).toBe(false);
    expect(findLayerById(document!.layers, 'outer')?.collapsed).toBe(false);
    expect(rowIds(document!)).toContain(document!.activeLayerId!);
  });

  it('records exactly one history entry for a drop inside a collapsed group', () => {
    useEditorStore.getState().setDocument(collapsedStack());

    useEditorStore.getState().reorderLayer('background', 'inner', 'inside');

    const state = useEditorStore.getState();

    expect(state.history.undoStack).toHaveLength(1);
    expect(state.history.undoStack[0]?.label).toBe('Reorder layer');
    expect(findLayerById(state.document!.layers, 'inner')?.collapsed).toBe(false);
    expect(rowIds(state.document!)).toContain('background');
  });

  it('restores the closed group when the add is undone', () => {
    useEditorStore.getState().setDocument(collapsedStack());
    useEditorStore.getState().addLayer({ name: 'Added' });
    useEditorStore.getState().undo();

    const document = useEditorStore.getState().document!;

    expect(findLayerById(document.layers, 'inner')?.collapsed).toBe(true);
    expect(findLayerById(document.layers, 'outer')?.collapsed).toBe(true);
  });
});


describe('independent layer insertion near clipping runs', () => {
  it.each(['artwork', 'shade', 'highlight'])('preserves the bag-like run when %s is active', (activeId) => {
    const bag = createGroupLayer({ id: 'bag', name: 'Bag', width: 40, height: 40 });
    const backdrop = createRasterLayer({ id: 'backdrop', name: 'Backdrop', width: 40, height: 40, parentId: bag.id });
    const artwork = createRasterLayer({ id: 'artwork', name: 'Artwork', width: 40, height: 40, parentId: bag.id });
    const shade = createRasterLayer({ id: 'shade', name: 'Shade', width: 40, height: 40, parentId: bag.id, clipToBelow: true });
    const highlight = createRasterLayer({ id: 'highlight', name: 'Highlight', width: 40, height: 40, parentId: bag.id, clipToBelow: true });
    const document = createDocument({ id: 'bag-document', name: 'Bag', width: 40, height: 40, layers: [bag, backdrop, artwork, shade, highlight], activeLayerId: activeId });
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().addAdjustmentLayer('exposure');
    const after = useEditorStore.getState().document!;
    expect(clippingBaseForLayer(after.layers, shade.id)?.id).toBe(artwork.id);
    expect(clippingBaseForLayer(after.layers, highlight.id)?.id).toBe(artwork.id);
    expect(after.layers.map((layer) => layer.id).slice(0, 5)).toEqual([bag.id, backdrop.id, artwork.id, shade.id, highlight.id]);
    expect(after.layers[5]?.type).toBe('adjustment');
    expect(after.layers.find((layer) => layer.id === shade.id)).toBe(shade);
    useEditorStore.getState().undo();
    expect(clippingBaseForLayer(useEditorStore.getState().document!.layers, highlight.id)?.id).toBe(artwork.id);
    useEditorStore.getState().redo();
    expect(clippingBaseForLayer(useEditorStore.getState().document!.layers, highlight.id)?.id).toBe(artwork.id);
  });
});


it('uses a selected group as the parent for a new child but as the sibling anchor for a new group', () => {
  const base = createRasterLayer({ id: 'base', name: 'Base', width: 40, height: 40 });
  const clippedGroup = createGroupLayer({ id: 'clip-group', name: 'Clip group', width: 40, height: 40, clipToBelow: true });
  const child = createRasterLayer({ id: 'child', name: 'Child', width: 40, height: 40, parentId: clippedGroup.id });
  const tail = createRasterLayer({ id: 'tail', name: 'Tail', width: 40, height: 40, clipToBelow: true });
  const document = createDocument({ name: 'Clipped group', width: 40, height: 40, layers: [base, clippedGroup, child, tail], activeLayerId: clippedGroup.id });
  useEditorStore.getState().setDocument(document);
  useEditorStore.getState().addLayer();
  let after = useEditorStore.getState().document!;
  expect(after.layers[2]?.parentId).toBe(clippedGroup.id);
  expect(clippingBaseForLayer(after.layers, tail.id)?.id).toBe(base.id);
  useEditorStore.getState().undo();
  useEditorStore.getState().addGroup();
  after = useEditorStore.getState().document!;
  expect(after.layers.map((layer) => layer.id).slice(0, 4)).toEqual([base.id, clippedGroup.id, child.id, tail.id]);
  expect(after.layers[4]).toMatchObject({ type: 'group', parentId: null });
  expect(clippingBaseForLayer(after.layers, tail.id)?.id).toBe(base.id);
});


it.each(['raster', 'group', 'text', 'shape', 'adjustment'] as const)(
  'keeps an existing clip anchored when adding an independent %s',
  (kind) => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 40, height: 40 });
    const clip = createRasterLayer({ id: 'clip', name: 'Clip', width: 40, height: 40, clipToBelow: true });
    const document = createDocument({ name: 'Clipped', width: 40, height: 40, layers: [base, clip], activeLayerId: base.id });
    useEditorStore.getState().setDocument(document);
    const state = useEditorStore.getState();
    if (kind === 'raster') state.addLayer();
    if (kind === 'group') state.addGroup();
    if (kind === 'text') state.addTextLayer({ content: 'Headline' });
    if (kind === 'shape') state.addShapeLayer('rect', { x: 1, y: 1, w: 10, h: 10 }, { fill: createVectorFill({ color: '#ff0000' }), stroke: createVectorStroke({ color: '#000000' }) });
    if (kind === 'adjustment') state.addAdjustmentLayer('exposure');
    const after = useEditorStore.getState().document!;
    expect(after.layers.slice(0, 2).map((layer) => layer.id)).toEqual([base.id, clip.id]);
    expect(after.layers).toHaveLength(3);
    expect(clippingBaseForLayer(after.layers, clip.id)?.id).toBe(base.id);
  },
);
