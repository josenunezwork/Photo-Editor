import { describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

describe('permissive ownership advancement', () => {
  it('rejects every official preview/settlement path after a raw same-id clone and never runs the release finalizer', () => {
    const source = createBlankDocument(20, 20, 'Ownership laundering source');
    useEditorStore.getState().setDocument(source);
    const token = useEditorStore.getState().acquireDocumentIsolation(source.id, { mode: 'permissive' });
    const layerId = source.activeLayerId;
    if (!layerId) throw new Error('Expected a layer.');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const owned = useEditorStore.getState().document!;
    const effect = owned.layers.find((layer) => layer.id === layerId)?.effects[0];
    if (!effect) throw new Error('Expected an effect.');
    const draft = useEditorStore.getState().beginEffectParamChange(layerId, effect.id);
    if (draft.status !== 'started') throw new Error('Expected an effect draft.');
    const rawClone = { ...owned, layers: [...owned.layers] };
    useEditorStore.setState({ document: rawClone });
    expect(useEditorStore.getState().isolationOwnsDocument(token, rawClone)).toBe(false);

    const mutators = [
      () => useEditorStore.getState().previewDocument({ ...rawClone, name: 'Foreign preview' }),
      () => useEditorStore.getState().setActiveLayer(layerId),
      () => useEditorStore.getState().previewLayerOpacity(layerId, 0.5),
    ];
    for (const [index, mutate] of mutators.entries()) {
      expect(mutate, `mutator ${index}`).toThrow('lost ownership');
      expect(useEditorStore.getState().document).toBe(rawClone);
      expect(useEditorStore.getState().isolationOwnsDocument(token, rawClone)).toBe(false);
    }

    expect(useEditorStore.getState().previewEffectOpacity(draft.token, 0.5).status).toBe('refused');
    expect(useEditorStore.getState().previewEffectParam(draft.token, 'brightness', 0.1).status).toBe('refused');
    expect(useEditorStore.getState().commitEffectParamChange(draft.token).status).toBe('refused');
    expect(useEditorStore.getState().document).toBe(rawClone);
    expect(useEditorStore.getState().isolationOwnsDocument(token, rawClone)).toBe(false);

    const finalize = vi.fn();
    expect(() => useEditorStore.getState().releaseDocumentIsolation(token, () => false, finalize)).toThrow('postcondition failed');
    expect(finalize).not.toHaveBeenCalled();
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: source.id, reason: 'restore-integrity-failed' });
  });
});
