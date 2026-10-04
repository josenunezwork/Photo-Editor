import { describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

describe('document isolation release postconditions', () => {
  it('tracks official tokenless permissive mutations by exact object', () => {
    const source = createBlankDocument(20, 20, 'Permissive ownership source');
    useEditorStore.getState().setDocument(source);
    const token = useEditorStore.getState().acquireDocumentIsolation(source.id, { mode: 'permissive' });

    const officialMutation = { ...source, name: 'Official permissive preview' };
    useEditorStore.getState().previewDocument(officialMutation);
    expect(useEditorStore.getState().isolationOwnsDocument(token, officialMutation)).toBe(true);

    const layerId = officialMutation.activeLayerId;
    if (!layerId) throw new Error('Expected a permissive ownership layer.');
    useEditorStore.getState().setActiveLayer(layerId);
    const layerOpacity = useEditorStore.getState().beginLayerOpacityChange(layerId);
    if (layerOpacity.status !== 'started') throw new Error('Expected a layer opacity token.');
    expect(useEditorStore.getState().previewLayerOpacity(layerOpacity.token, 0.6).status).toBe('previewed');
    const opacityPreview = useEditorStore.getState().document;
    expect(opacityPreview).not.toBeNull();
    expect(useEditorStore.getState().isolationOwnsDocument(token, opacityPreview!)).toBe(true);

    expect(useEditorStore.getState().commitLayerOpacityChange(layerOpacity.token)).toEqual({ status: 'committed', undoReady: true });
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const effect = useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.effects[0];
    if (!effect) throw new Error('Expected a permissive ownership effect.');
    const opacityDraft = useEditorStore.getState().beginEffectParamChange(layerId, effect.id, 'opacity');
    if (opacityDraft.status !== 'started') throw new Error('Expected an opacity draft.');
    useEditorStore.getState().previewEffectOpacity(opacityDraft.token, 0.6);
    const effectOpacityPreview = useEditorStore.getState().document;
    expect(effectOpacityPreview).not.toBeNull();
    expect(useEditorStore.getState().isolationOwnsDocument(token, effectOpacityPreview!)).toBe(true);
    expect(useEditorStore.getState().commitEffectParamChange(opacityDraft.token).status).toBe('committed');
    const paramDraft = useEditorStore.getState().beginEffectParamChange(layerId, effect.id);
    if (paramDraft.status !== 'started') throw new Error('Expected a parameter draft.');
    useEditorStore.getState().previewEffectParam(paramDraft.token, 'brightness', 0.1);
    const effectParamPreview = useEditorStore.getState().document;
    expect(effectParamPreview).not.toBeNull();
    expect(useEditorStore.getState().isolationOwnsDocument(token, effectParamPreview!)).toBe(true);
    useEditorStore.getState().commitEffectParamChange(paramDraft.token);
    const settledPreview = useEditorStore.getState().document;
    expect(settledPreview).not.toBeNull();
    expect(useEditorStore.getState().isolationOwnsDocument(token, settledPreview!)).toBe(true);

    const finalize = vi.fn();
    expect(() => useEditorStore.getState().releaseDocumentIsolation(token, () => {
      return useEditorStore.getState().document === settledPreview;
    }, finalize)).not.toThrow();
    expect(finalize).toHaveBeenCalledOnce();
  });

  it('quarantines when a raw same-id clone is injected during the public release falling edge', () => {
    const source = createBlankDocument(20, 20, 'Release postcondition source');
    useEditorStore.getState().setDocument(source);
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    const token = useEditorStore.getState().acquireDocumentIsolation(source.id);

    let tampered = false;
    const unsubscribe = useEditorStore.subscribe((state, previousState) => {
      if (!tampered && previousState.automationDocumentIsolationActive && !state.automationDocumentIsolationActive) {
        tampered = true;
        useEditorStore.setState({ document: { ...source, layers: [...source.layers] } });
      }
    });

    expect(() => useEditorStore.getState().releaseDocumentIsolation(token, () => {
      const current = useEditorStore.getState().captureDocumentSession();
      return current.document === sourceSession.document && current.viewport === sourceSession.viewport;
    })).toThrow('postcondition failed');
    unsubscribe();

    const quarantined = useEditorStore.getState();
    expect(tampered).toBe(true);
    expect(quarantined.automationDocumentIsolationActive).toBe(true);
    expect(quarantined.automationIsolationQuarantine).toEqual({
      documentId: source.id,
      reason: 'restore-integrity-failed',
    });
    expect(() => quarantined.releaseDocumentIsolation(token, () => true)).toThrow('recovery is required');
    expect(() => quarantined.restoreDocumentSession(sourceSession, token)).toThrow('recovery is required');
  });

});
