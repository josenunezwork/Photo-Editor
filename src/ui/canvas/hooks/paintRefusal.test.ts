import { describe, expect, it } from 'vitest';

import { createBlankDocument, replaceLayers } from '@/model/Document';
import { createGroupLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { paintLockRefusal } from '@/ui/canvas/lockRefusal';
import { emptyLayerRefusal, liveContentRefusal, maskSelectedRefusal, showLayerAction } from './paintRefusal';

const state = () => useEditorStore.getState();

describe('paint refusals offer the step that makes the next press work', () => {
  it('paint on a text layer offers a new layer over it, and Clone then samples every layer', () => {
    const text = { ...createRasterLayer({ name: 'Headline', width: 64, height: 64 }), text: createTextContent(64, 64) };
    const document = replaceLayers(createBlankDocument(64, 64, 'a'), [text], text.id);
    state().setDocument(document);
    state().updateToolOptions({ cloneSampleMerged: false });
    const refusal = liveContentRefusal(document, text, 'clone');
    expect(refusal.message).toContain('“Headline” is a text layer');
    refusal.action.run();
    const live = state().document!;
    expect(live.layers).toHaveLength(2);
    expect(live.activeLayerId).not.toBe(text.id);
    expect(state().toolOptions.cloneSampleMerged).toBe(true);
    // A notice that outlives its layer does nothing.
    refusal.action.run();
    expect(state().document).toBe(live);
  });

  it('tools that only change existing pixels offer Rasterize instead', () => {
    const text = { ...createRasterLayer({ name: 'Headline', width: 64, height: 64 }), text: createTextContent(64, 64) };
    const document = replaceLayers(createBlankDocument(64, 64, 'a'), [text], text.id);
    for (const tool of ['eraser', 'dodgeBurn', 'smudge', 'blurSharpen'] as const) {
      expect(liveContentRefusal(document, text, tool).action.label).toBe('Rasterize');
    }
  });

  it('a pixels-only tool on a mask offers to switch to the pixels', () => {
    const layer = createRasterLayer({ name: 'Photo', width: 64, height: 64, hasMask: true });
    const document = replaceLayers(createBlankDocument(64, 64, 'a'), [layer], layer.id);
    state().setDocument(document);
    state().setActiveEditTarget({ kind: 'mask', layerId: layer.id });
    maskSelectedRefusal(document, layer).action.run();
    expect(state().activeEditTarget?.kind).toBe('layer');
  });

  it('a lock offers Unlock, which frees the layer from every locked group it is in, in one Undo step', () => {
    const outer = createGroupLayer({ name: 'Page', width: 64, height: 64, locked: true });
    const inner = createGroupLayer({ name: 'Set', width: 64, height: 64, locked: true, parentId: outer.id });
    const photo = { ...createRasterLayer({ name: 'Photo', width: 64, height: 64, parentId: inner.id }), transparencyLocked: true };
    state().setDocument(replaceLayers(createBlankDocument(64, 64, 'a'), [outer, inner, photo], photo.id));
    const refusal = () => paintLockRefusal(state().document!);
    expect(refusal()?.message).toBe('“Photo” is in a locked group, “Set”.');
    refusal()!.action.run();
    expect(state().history.undoStack).toHaveLength(1);
    // Its own locked transparent pixels hold no tool: each keeps the coverage instead.
    expect(refusal()).toBeNull();
  });

  it('offers Show Layer only when the layer’s own eye hides it', () => {
    const group = createGroupLayer({ name: 'Group', width: 64, height: 64, visible: false });
    const inHiddenGroup = createRasterLayer({ name: 'Child', width: 64, height: 64, parentId: group.id, visible: false });
    const alone = createRasterLayer({ name: 'Photo', width: 64, height: 64, visible: false });
    const document = replaceLayers(createBlankDocument(64, 64, 'a'), [group, inHiddenGroup, alone], alone.id);
    expect(showLayerAction(document, inHiddenGroup)).toBeUndefined();
    state().setDocument(document);
    showLayerAction(document, alone)!.run();
    expect(state().document!.layers.find((layer) => layer.id === alone.id)!.visible).toBe(true);
  });

  it('empty layer refusal offers the nearest editable non-empty pixel layer and switches to it', () => {
    const photo = createRasterLayer({ name: 'Photo', width: 64, height: 64 });
    const hidden = createRasterLayer({ name: 'Hidden', width: 64, height: 64, visible: false });
    const emptyMiddle = createRasterLayer({ name: 'Middle', width: 64, height: 64 });
    const top = createRasterLayer({ name: 'Layer 1', width: 64, height: 64 });
    const document = replaceLayers(createBlankDocument(64, 64, 'a'), [photo, hidden, emptyMiddle, top], top.id);
    state().setDocument(document);
    const refusal = emptyLayerRefusal(document, top, (candidate) => candidate.id === emptyMiddle.id || candidate.id === top.id);
    expect(refusal.action?.label).toBe('Select “Photo”');
    refusal.action!.run();
    expect(state().document!.activeLayerId).toBe(photo.id);
    // A notice that outlives its layer does nothing.
    refusal.action!.run();
    expect(state().document!.activeLayerId).toBe(photo.id);
    // Without another editable pixel layer, no button is offered.
    const alone = replaceLayers(createBlankDocument(64, 64, 'b'), [top], top.id);
    expect(emptyLayerRefusal(alone, top, () => true).action).toBeUndefined();
  });
});
