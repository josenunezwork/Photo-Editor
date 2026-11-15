import { afterEach, describe, expect, it } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { conflictEffectDraft } from '@/state/effectDraft';

import { usesAdjustmentDragPreview } from './adjustmentDragPreview';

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
