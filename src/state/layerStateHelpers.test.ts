import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument, flattenLayerTreeTopDown } from '@/model/Document';
import { createGroupLayer, createRasterLayer, findLayerById } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { createVectorFill, createVectorStroke } from '@/model/VectorContent';

import { useEditorStore } from './editorStore';
import { expandAncestorGroups, insertLayer, isolateLayerVisibilityInDocument, moveLayerSetOneStep, moveLayerSetToSiblingBoundary, parentForNewLayer, reorderLayerSet } from './layerStateHelpers';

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
    expect(rowIds(next)).toEqual(['outer', 'inner', 'background', 'child']);
  });

  it('places dropped layers at the top of a non-empty group above existing children', () => {
    const base = createRasterLayer({ height: 40, id: 'base', name: 'Base', width: 40 });
    const group = createGroupLayer({ height: 40, id: 'group', name: 'Product', width: 40 });
    const shadow = createRasterLayer({ height: 40, id: 'shadow', name: 'Shadow', parentId: group.id, width: 40 });
    const cutout = createRasterLayer({ height: 40, id: 'cutout', name: 'Cutout', parentId: group.id, width: 40 });
    const document = createDocument({
      activeLayerId: base.id,
      height: 40,
      layers: [base, group, shadow, cutout],
      name: 'Non-empty group drop',
      width: 40,
    });

    const next = reorderLayerSet(document, [base.id], group.id, 'inside');

    expect(rowIds(next)).toEqual(['group', 'base', 'cutout', 'shadow']);
    expect(next.layers.filter((layer) => layer.parentId === group.id).map((layer) => layer.id)).toEqual(['shadow', 'cutout', 'base']);

    // Multi-layer drop preserves order at the top of the group without dropping or duplicating any layer.
    const extra = createRasterLayer({ height: 40, id: 'extra', name: 'Extra', width: 40 });
    const multiDoc = createDocument({
      activeLayerId: extra.id,
      height: 40,
      layers: [base, extra, group, shadow, cutout],
      name: 'Multi-layer group drop',
      width: 40,
    });
    const multiNext = reorderLayerSet(multiDoc, [base.id, extra.id], group.id, 'inside');
    expect(multiNext.layers).toHaveLength(multiDoc.layers.length);
    expect(new Set(multiNext.layers.map((layer) => layer.id)).size).toBe(multiDoc.layers.length);
    expect(rowIds(multiNext)).toEqual(['group', 'extra', 'base', 'cutout', 'shadow']);
  });

  it('still refuses a drop that changes nothing', () => {
    const document = collapsedStack();

    expect(reorderLayerSet(document, ['inner'], 'inner', 'inside')).toBe(document);
    expect(reorderLayerSet(document, ['outer'], 'child', 'inside')).toBe(document);
  });

  it('places a drop above a moved group between the group and an intervening sibling rather than past stale descendants', () => {
    const group = createGroupLayer({ height: 40, id: 'group', name: 'Group', width: 40 });
    const sibling = createRasterLayer({ height: 40, id: 'sibling', name: 'Sibling', width: 40 });
    const child = createRasterLayer({ height: 40, id: 'child', name: 'Child', parentId: group.id, width: 40 });
    const third = createRasterLayer({ height: 40, id: 'third', name: 'Third', width: 40 });
    const document = createDocument({
      activeLayerId: third.id,
      height: 40,
      layers: [group, sibling, child, third],
      name: 'Non-contiguous group drop above',
      width: 40,
    });

    const next = reorderLayerSet(document, [third.id], group.id, 'above');

    expect(rowIds(next)).toEqual(['sibling', 'third', 'group', 'child']);
  });
});

describe('moveLayerSetOneStep and moveLayerSetToSiblingBoundary', () => {
  function fourSiblingStack() {
    const size = { height: 40, width: 40 };
    const a = createRasterLayer({ ...size, id: 'a', name: 'A' });
    const b = createRasterLayer({ ...size, id: 'b', name: 'B' });
    const c = createRasterLayer({ ...size, id: 'c', name: 'C' });
    const d = createRasterLayer({ ...size, id: 'd', name: 'D' });
    return createDocument({ ...size, activeLayerId: b.id, layers: [a, b, c, d], name: 'Four siblings' });
  }

  it('moves multi-selected siblings up, down, to top, and to bottom together preserving order in one History entry', () => {
    const initial = fourSiblingStack();
    useEditorStore.getState().setDocument(initial);
    useEditorStore.getState().setLayerSelection(['b', 'c'], 'c');

    useEditorStore.getState().moveActiveLayer(1);
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['a', 'd', 'b', 'c']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Move layer up');

    // Already at top: no-op and no extra History entry.
    useEditorStore.getState().moveActiveLayer(1);
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['a', 'd', 'b', 'c']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    useEditorStore.getState().moveActiveLayerToBoundary(-1);
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['b', 'c', 'a', 'd']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
    expect(useEditorStore.getState().history.undoStack[1]?.label).toBe('Move layer to bottom');

    useEditorStore.getState().moveActiveLayer(1);
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['a', 'b', 'c', 'd']);

    useEditorStore.getState().moveActiveLayerToBoundary(1);
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['a', 'd', 'b', 'c']);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('moves non-contiguous multi-selected siblings and ignores descendants of selected groups', () => {
    const doc = fourSiblingStack();
    const steppedDown = moveLayerSetOneStep(doc, ['b', 'd'], -1);
    expect(steppedDown.layers.map((layer) => layer.id)).toEqual(['b', 'a', 'd', 'c']);

    const toTop = moveLayerSetToSiblingBoundary(doc, ['a', 'c'], 1);
    expect(toTop.layers.map((layer) => layer.id)).toEqual(['b', 'd', 'a', 'c']);

    const group = createGroupLayer({ height: 40, id: 'g', name: 'G', width: 40 });
    const g1 = createRasterLayer({ height: 40, id: 'g1', name: 'G1', parentId: 'g', width: 40 });
    const g2 = createRasterLayer({ height: 40, id: 'g2', name: 'G2', parentId: 'g', width: 40 });
    const base = createRasterLayer({ height: 40, id: 'base', name: 'Base', width: 40 });
    const groupedDoc = createDocument({ activeLayerId: 'g', height: 40, layers: [base, group, g1, g2], name: 'Grouped', width: 40 });
    // Group is already at top of root; selecting its bottom child too must not shift the child inside the group.
    expect(moveLayerSetOneStep(groupedDoc, ['g', 'g1'], 1)).toBe(groupedDoc);

    // Selecting a root layer and a child inside an unselected group moves each within its own parent without losing or duplicating any layer.
    const mixed = moveLayerSetOneStep(groupedDoc, ['base', 'g1'], 1);
    expect(mixed.layers).toHaveLength(groupedDoc.layers.length);
    expect(new Set(mixed.layers.map((layer) => layer.id)).size).toBe(groupedDoc.layers.length);
    expect(rowIds(mixed)).toEqual(['base', 'g', 'g1', 'g2']);
  });
});

describe('layer visibility isolation', () => {
  function soloStack() {
    const size = { height: 40, width: 40 };
    const bg = createRasterLayer({ ...size, id: 'bg', name: 'Background' });
    const hiddenRef = createRasterLayer({ ...size, id: 'hidden-ref', name: 'Reference', visible: false });
    const subject = createRasterLayer({ ...size, id: 'subject', name: 'Subject' });
    return createDocument({ ...size, name: 'Solo', layers: [bg, hiddenRef, subject], activeLayerId: subject.id });
  }
  const visibility = () => useEditorStore.getState().document!.layers.map((layer) => [layer.id, layer.visible]);
  const labels = () => useEditorStore.getState().history.undoStack.map((entry) => entry.label);

  it('restores the pre-solo visibility when the same layer is soloed again, in one undoable step', () => {
    useEditorStore.getState().setDocument(soloStack());

    useEditorStore.getState().isolateLayerVisibility('subject');
    expect(visibility()).toEqual([['bg', false], ['hidden-ref', false], ['subject', true]]);

    useEditorStore.getState().isolateLayerVisibility('subject');
    expect(visibility()).toEqual([['bg', true], ['hidden-ref', false], ['subject', true]]);
    expect(labels()).toEqual(['Show only this layer', 'Restore layer visibility']);

    useEditorStore.getState().undo();
    expect(visibility()).toEqual([['bg', false], ['hidden-ref', false], ['subject', true]]);
    useEditorStore.getState().undo();
    expect(visibility()).toEqual([['bg', true], ['hidden-ref', false], ['subject', true]]);

    // Redo back into solo, then toggle off again: the snapshot still applies.
    useEditorStore.getState().redo();
    useEditorStore.getState().isolateLayerVisibility('subject');
    expect(visibility()).toEqual([['bg', true], ['hidden-ref', false], ['subject', true]]);
  });

  it('shows every layer when the layer is already the only visible one and nothing was saved', () => {
    const doc = soloStack();
    useEditorStore.getState().setDocument({ ...doc, layers: doc.layers.map((layer) => ({ ...layer, visible: layer.id === 'subject' })) });

    useEditorStore.getState().isolateLayerVisibility('subject');

    expect(visibility()).toEqual([['bg', true], ['hidden-ref', true], ['subject', true]]);
    expect(labels()).toEqual(['Restore layer visibility']);
  });

  it('ignores a stale snapshot after the person changed visibility by hand or switched documents', () => {
    useEditorStore.getState().setDocument(soloStack());
    useEditorStore.getState().isolateLayerVisibility('subject');
    // Showing and re-hiding the reference by hand leaves the same visibility as the solo, so the snapshot still applies.
    useEditorStore.getState().setLayerVisibility('bg', true, false);
    useEditorStore.getState().setLayerVisibility('bg', false, false);
    useEditorStore.getState().isolateLayerVisibility('subject');
    expect(visibility()).toEqual([['bg', true], ['hidden-ref', false], ['subject', true]]);

    // A different document with the same layer ids never reuses the first document's snapshot.
    useEditorStore.getState().setDocument(soloStack());
    useEditorStore.getState().isolateLayerVisibility('subject');
    const other = soloStack();
    useEditorStore.getState().setDocument({ ...other, layers: other.layers.map((layer) => ({ ...layer, visible: layer.id === 'subject' })) });
    useEditorStore.getState().isolateLayerVisibility('subject');
    expect(visibility()).toEqual([['bg', true], ['hidden-ref', true], ['subject', true]]);
  });

  it('solos again instead of restoring once a layer added during solo is visible', () => {
    useEditorStore.getState().setDocument(soloStack());
    useEditorStore.getState().isolateLayerVisibility('subject');
    const doc = useEditorStore.getState().document!;
    const added = createRasterLayer({ height: 40, width: 40, id: 'added', name: 'Added' });
    useEditorStore.setState({ document: { ...doc, layers: [...doc.layers, added] } });

    useEditorStore.getState().isolateLayerVisibility('subject');

    // 'added' is visible, so solo is not active any more: the second click solos again, hiding it.
    expect(visibility()).toEqual([['bg', false], ['hidden-ref', false], ['subject', true], ['added', false]]);
  });

  it.each([true, false])('keeps the clipping base with original visibility %s and undoes solo in one step', (baseVisible) => {
    const size = { height: 40, width: 40 };
    const backdrop = createRasterLayer({ ...size, id: 'backdrop', name: 'Backdrop' });
    const base = createRasterLayer({ ...size, id: 'base', name: 'Base', visible: baseVisible });
    const otherClip = createRasterLayer({ ...size, id: 'other-clip', name: 'Other clip', clipToBelow: true });
    const target = createRasterLayer({ ...size, id: 'target', name: 'Target', clipToBelow: true });
    useEditorStore.getState().setDocument(createDocument({
      ...size, name: 'Clipping run', layers: [backdrop, base, otherClip, target], activeLayerId: target.id,
    }));
    const before = useEditorStore.getState().document!;

    useEditorStore.getState().isolateLayerVisibility(target.id);

    const after = useEditorStore.getState().document!;
    expect(after.layers).toEqual([
      { ...backdrop, visible: false },
      { ...base, visible: true },
      { ...otherClip, visible: false },
      target,
    ]);
    expect(useEditorStore.getState().history.undoStack.map((entry) => entry.label)).toEqual(['Show only this layer']);

    useEditorStore.getState().undo();

    expect(useEditorStore.getState().document).toEqual(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('retains the bases of a clipped child and its clipped parent, with each base group’s child visibility intact', () => {
    const size = { height: 40, width: 40 };
    const outerBase = createGroupLayer({ ...size, id: 'outer-base', name: 'Outer base' });
    const outerArt = createRasterLayer({ ...size, id: 'outer-art', name: 'Outer art', parentId: outerBase.id });
    const hiddenArt = createRasterLayer({ ...size, id: 'hidden-art', name: 'Hidden art', parentId: outerBase.id, visible: false });
    const outer = createGroupLayer({ ...size, id: 'outer', name: 'Outer clip', clipToBelow: true, visible: false });
    const innerBase = createGroupLayer({ ...size, id: 'inner-base', name: 'Inner base', parentId: outer.id, visible: false });
    const innerArt = createRasterLayer({ ...size, id: 'inner-art', name: 'Inner art', parentId: innerBase.id });
    const target = createRasterLayer({ ...size, id: 'target', name: 'Target', parentId: outer.id, clipToBelow: true, visible: false });
    const peer = createRasterLayer({ ...size, id: 'peer', name: 'Peer', parentId: outer.id, clipToBelow: true });
    const document = createDocument({
      ...size, name: 'Nested clipping runs', layers: [outerBase, outerArt, hiddenArt, outer, innerBase, innerArt, target, peer],
    });

    const after = isolateLayerVisibilityInDocument(document, target.id);

    expect(after.layers).toEqual([
      outerBase, outerArt, hiddenArt,
      { ...outer, visible: true },
      { ...innerBase, visible: true }, innerArt,
      { ...target, visible: true }, { ...peer, visible: false },
    ]);
  });

  it('preserves the existing child visibility of a soloed group and ignores an unknown target', () => {
    const size = { height: 40, width: 40 };
    const backdrop = createRasterLayer({ ...size, id: 'backdrop', name: 'Backdrop' });
    const target = createGroupLayer({ ...size, id: 'target', name: 'Target', visible: false });
    const hiddenBase = createRasterLayer({ ...size, id: 'base', name: 'Hidden base', parentId: target.id, visible: false });
    const clipped = createRasterLayer({ ...size, id: 'clip', name: 'Clip', parentId: target.id, clipToBelow: true });
    const document = createDocument({ ...size, name: 'Group solo', layers: [backdrop, target, hiddenBase, clipped] });

    expect(isolateLayerVisibilityInDocument(document, target.id).layers).toEqual([
      { ...backdrop, visible: false }, { ...target, visible: true }, hiddenBase, clipped,
    ]);
    expect(isolateLayerVisibilityInDocument(document, 'missing')).toBe(document);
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
