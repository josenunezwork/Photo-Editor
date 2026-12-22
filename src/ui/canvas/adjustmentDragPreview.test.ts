import { afterEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { conflictEffectDraft } from '@/state/effectDraft';

import { usesAdjustmentDragPreview, usesGeometryDragPreview } from './adjustmentDragPreview';

afterEach(() => {
  const state = useEditorStore.getState();
  if (state.effectDraft?.phase === 'active') state.cancelEffectParamChange(state.effectDraft.token);
  useEditorStore.getState().setDocument(null);
});

describe('adjustment drag display resolution', () => {
  it('uses screen resolution only while the gesture owns the displayed document and settles on release', () => {
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('exposure');
    const before = useEditorStore.getState().document!;
    const layer = before.layers.find(layer => layer.id === before.activeLayerId)!;
    const begin = useEditorStore.getState().beginEffectParamChange(layer.id, layer.effects[0]!.id);
    expect(begin.status).toBe('started');
    if (begin.status !== 'started') throw new Error('Gesture admission failed');
    useEditorStore.getState().previewEffectParam(begin.token, 'exposure', 0.5);
    const active = useEditorStore.getState();
    expect(usesAdjustmentDragPreview(active.effectDraft, active.document, active.document!)).toBe(true);
    expect(usesAdjustmentDragPreview(active.effectDraft, before, before)).toBe(false);
    expect(usesAdjustmentDragPreview(active.effectDraft, active.document, { ...active.document! })).toBe(false);
    expect(usesAdjustmentDragPreview(conflictEffectDraft(active.effectDraft!), active.document, active.document!)).toBe(false);
    active.commitEffectParamChange(begin.token);
    const settled = useEditorStore.getState();
    expect(usesAdjustmentDragPreview(settled.effectDraft, settled.document, settled.document!)).toBe(false);
  });
});

describe('move and transform drag display resolution', () => {
  const drag = (width: number, height: number, count: number, moved: number, hiddenAbove = false) => {
    const before = {
      ...createDocument({ height, name: 'Stack', width }),
      layers: Array.from({ length: count }, (_, index) => ({
        ...createRasterLayer({ height, id: 'layer-' + index.toString(), name: 'Layer', width }), visible: !hiddenAbove || index <= moved,
      })),
    };
    const layers = before.layers.map((layer, index) => (index === moved ? { ...layer, offset: { x: 5, y: 5 } } : layer));
    return { before, preview: { ...before, layers } };
  };

  it('uses screen resolution when every move would blend many full-size layers again', () => {
    expect(usesGeometryDragPreview(drag(4000, 3000, 20, 3))).toBe(true);
    expect(usesGeometryDragPreview(drag(8192, 5504, 4, 2))).toBe(true);
  });

  it('stays at full size when the layers below are cached and little lies above', () => {
    expect(usesGeometryDragPreview(drag(4000, 3000, 20, 19))).toBe(false);
    expect(usesGeometryDragPreview(drag(8192, 5504, 20, 19))).toBe(false);
    expect(usesGeometryDragPreview(drag(6000, 4000, 1, 0))).toBe(false);
    expect(usesGeometryDragPreview(drag(1200, 800, 40, 0))).toBe(false);
    expect(usesGeometryDragPreview(drag(4000, 3000, 20, 3, true))).toBe(false);
  });

  it('stays at full size for a preview that moves nothing', () => {
    const { before } = drag(4000, 3000, 20, 3);
    expect(usesGeometryDragPreview({ before, preview: before })).toBe(false);
  });
});
