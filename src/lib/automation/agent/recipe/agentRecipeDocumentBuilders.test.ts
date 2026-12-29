import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { useEditorStore } from '@/state/editorStore';

import { buildAddTextLayerDocumentV1, buildAgentTextLayerV1, buildDocumentGeometryDocumentV1 } from './agentRecipeDocumentBuilders';

function fixture(revision = 8) {
  const raster = createRasterLayer({ id: 'raster-private-id', name: 'Private raster', width: 80, height: 40 });
  const document = createDocument({ id: 'document-private-id', name: 'Private document', width: 80, height: 40, layers: [raster], activeLayerId: raster.id });
  document.revision = revision;
  return document;
}

beforeEach(() => useEditorStore.getState().setDocument(null));

describe('Agent recipe document builders', () => {
  it('inserts text after an active clipping base run without rebasing existing clipped siblings', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 80, height: 40 });
    const clipped = createRasterLayer({ id: 'clipped', name: 'Clipped', width: 80, height: 40, clipToBelow: true });
    const document = createDocument({ id: 'clip-document', name: 'Clip', width: 80, height: 40, layers: [base, clipped], activeLayerId: base.id });
    const text = buildAgentTextLayerV1(document, { content: 'Text' }, null);
    const after = buildAddTextLayerDocumentV1(document, text);
    expect(after.layers.map((layer) => layer.id)).toEqual([base.id, clipped.id, text.id]);
    expect(clippingBaseForLayer(after.layers, clipped.id)?.id).toBe(base.id);
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().commitDocumentChange('Add text layer', document, after);
    useEditorStore.getState().undo(); expect(clippingBaseForLayer(useEditorStore.getState().document!.layers, clipped.id)?.id).toBe(base.id);
    useEditorStore.getState().redo(); expect(clippingBaseForLayer(useEditorStore.getState().document!.layers, clipped.id)?.id).toBe(base.id);
  });

  it('keeps text as a child when the active layer is the destination group', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 80, height: 40 });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 80, height: 40, parentId: group.id });
    const sibling = createRasterLayer({ id: 'sibling', name: 'Sibling', width: 80, height: 40 });
    const document = createDocument({ name: 'Grouped', width: 80, height: 40, layers: [group, child, sibling], activeLayerId: group.id });
    const text = buildAgentTextLayerV1(document, { content: 'Text' }, group.id);
    const after = buildAddTextLayerDocumentV1(document, text);
    // Text lands at the top of the active group, above its existing child.
    expect(after.layers.map((layer) => layer.id)).toEqual([group.id, child.id, text.id, sibling.id]);
    expect(after.layers[2]?.parentId).toBe(group.id);
  });

  it('builds exact bundled typography without changing the source document revision', () => {
    const document = fixture(12);
    const action = {
      content: 'Headline', fontFamily: 'Georgia, "Times New Roman", serif' as const,
      fontWeight: 550, fontStretch: 80, letterSpacing: 1.5, lineHeight: 1.6,
    };
    const layer = buildAgentTextLayerV1(document, action, null);
    expect(layer.text).toMatchObject({
      content: 'Headline', fontFamily: 'Georgia, "Times New Roman", serif', fontWeight: 550,
      fontStretch: 80, letterSpacing: 1.5, lineHeight: 1.6,
    });
    const after = buildAddTextLayerDocumentV1(document, layer);
    expect(document).toMatchObject({ revision: 12, layers: [{ id: 'raster-private-id' }] });
    expect(after.revision).toBe(12);
    expect(after.layers).toHaveLength(2);
  });

  it('finds the complete clipping run when its active layer is a clipped middle or tail member', () => {
    const base = createRasterLayer({ id: 'base-run', name: 'Base', width: 80, height: 40 });
    const clip1 = createRasterLayer({ id: 'clip-one', name: 'Clip 1', width: 80, height: 40, clipToBelow: true });
    const clip2 = createRasterLayer({ id: 'clip-two', name: 'Clip 2', width: 80, height: 40, clipToBelow: true });
    const document = createDocument({ id: 'clip-active-document', name: 'Clip active', width: 80, height: 40, layers: [base, clip1, clip2], activeLayerId: clip1.id });
    const text = buildAgentTextLayerV1(document, { content: 'After run' }, null);
    const after = buildAddTextLayerDocumentV1(document, text);
    expect(after.layers.map((layer) => layer.id)).toEqual([base.id, clip1.id, clip2.id, text.id]);
    expect(clippingBaseForLayer(after.layers, clip1.id)?.id).toBe(base.id);
    expect(clippingBaseForLayer(after.layers, clip2.id)?.id).toBe(base.id);
  });

  it('keeps a nested clipped-group sibling run intact and inserts after the run subtree', () => {
    const base = createRasterLayer({ id: 'root-base', name: 'Base', width: 80, height: 40 });
    const group = createGroupLayer({ id: 'clipped-group', name: 'Clipped group', width: 80, height: 40, clipToBelow: true });
    const child = createRasterLayer({ id: 'group-child', name: 'Child', width: 80, height: 40, parentId: group.id });
    const clip2 = createRasterLayer({ id: 'root-clip-two', name: 'Clip 2', width: 80, height: 40, clipToBelow: true });
    const document = createDocument({ id: 'nested-clip-document', name: 'Nested', width: 80, height: 40, layers: [base, group, child, clip2], activeLayerId: base.id });
    const text = buildAgentTextLayerV1(document, { content: 'After nested run' }, null);
    const after = buildAddTextLayerDocumentV1(document, text);
    expect(after.layers.map((layer) => layer.id)).toEqual([base.id, group.id, child.id, clip2.id, text.id]);
    expect(clippingBaseForLayer(after.layers, group.id)?.id).toBe(base.id);
    expect(clippingBaseForLayer(after.layers, clip2.id)?.id).toBe(base.id);
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().commitDocumentChange('Add text layer', document, after);
    useEditorStore.getState().undo(); expect(clippingBaseForLayer(useEditorStore.getState().document!.layers, clip2.id)?.id).toBe(base.id);
    useEditorStore.getState().redo(); expect(clippingBaseForLayer(useEditorStore.getState().document!.layers, clip2.id)?.id).toBe(base.id);
  });

  it('makes flips and quarter turns their exact inverse cycles', () => {
    const document = fixture();
    const horizontal = buildDocumentGeometryDocumentV1(buildDocumentGeometryDocumentV1(document, 'flip-horizontal'), 'flip-horizontal');
    expect(horizontal).toEqual(document);
    let rotated = document;
    for (let count = 0; count < 4; count += 1) rotated = buildDocumentGeometryDocumentV1(rotated, 'rotate-90-cw');
    expect(rotated).toEqual(document);
  });

  it('applies Agent geometry to layout-frame coordinates and asymmetric insets literally', () => {
    const document = fixture();
    document.layoutFrames = [{ id: 'f', name: 'F', x: 10, y: 5, width: 30, height: 20, columns: 1, gutter: 0, margin: { top: 1, right: 2, bottom: 3, left: 4 }, safeArea: { top: 5, right: 6, bottom: 7, left: 8 }, visible: true }];
    const flipped = buildDocumentGeometryDocumentV1(document, 'flip-horizontal');
    expect(flipped.layoutFrames[0]).toMatchObject({ x: 40, margin: { left: 2, right: 4 }, safeArea: { left: 6, right: 8 } });
    const rotated = buildDocumentGeometryDocumentV1(document, 'rotate-90-cw');
    expect(rotated.layoutFrames[0]).toMatchObject({ x: 15, y: 10, width: 20, height: 30, margin: { top: 4, right: 1, bottom: 2, left: 3 } });
  });
});
