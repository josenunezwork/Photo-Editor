// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';
import { sameDocumentExceptEffectPreview, useDocumentExceptEffectPreview } from './effectPreviewDocument';

const store = () => useEditorStore.getState();
afterEach(() => {
  cleanup();
  const draft = store().effectDraft;
  if (draft?.phase === 'conflict') store().keepEffectDraftCurrentState(draft.token);
  else if (draft) store().cancelEffectParamChange(draft.token);
  act(() => store().setDocument(null));
});

function openWithBlur() {
  act(() => {
    store().setDocument(createBlankDocument(20, 20));
    store().addEffectToActiveLayer('gaussian-blur');
  });
  const layerId = store().activeLayerId!;
  const nodeId = store().document!.layers[0]!.effects[0]!.id;
  return { layerId, nodeId };
}

function beginDraft(layerId: string, nodeId: string, kind: 'param' | 'opacity' = 'param') {
  const draft = store().beginEffectParamChange(layerId, nodeId, kind);
  if (draft.status !== 'started') throw new Error('Expected draft');
  return draft.token;
}

describe('slider drags do not fan out to layer-list and menu subscribers', () => {
  it('holds the pre-drag document through preview ticks and re-renders once on commit', () => {
    const { layerId, nodeId } = openWithBlur();
    let renders = 0;
    const { result } = renderHook(() => { renders += 1; return useDocumentExceptEffectPreview(); });
    const before = store().document;
    const beforeIds = store().selectedLayerIds;
    expect(result.current).toBe(before);
    const rendersAtStart = renders;

    const token = beginDraft(layerId, nodeId);
    for (let tick = 1; tick <= 20; tick += 1) {
      act(() => { expect(store().previewEffectParam(token, 'stdDevX', tick).status).toBe('previewed'); });
    }
    // Each tick published a new live document; the held one did not change.
    expect(store().document).not.toBe(before);
    expect(store().document!.layers[0]!.effects[0]!.params.stdDevX).toBe(20);
    expect(store().selectedLayerIds).toBe(beforeIds);
    expect(result.current).toBe(before);
    expect(renders - rendersAtStart).toBe(0);

    act(() => { expect(store().commitEffectParamChange(token).status).toBe('committed'); });
    expect(result.current).toBe(store().document);
    expect(result.current!.layers[0]!.effects[0]!.params.stdDevX).toBe(20);
    expect(renders - rendersAtStart).toBe(1);
  });

  it('hands back the restored document after a cancelled drag and after Undo', () => {
    const { layerId, nodeId } = openWithBlur();
    const { result } = renderHook(() => useDocumentExceptEffectPreview());
    const before = store().document;
    const token = beginDraft(layerId, nodeId, 'opacity');
    act(() => { store().previewEffectOpacity(token, 0.4); });
    expect(result.current).toBe(before);
    act(() => { store().cancelEffectParamChange(token); });
    expect(result.current).toBe(store().document);
    expect(result.current!.layers[0]!.effects[0]!.opacity).toBe(before!.layers[0]!.effects[0]!.opacity);

    const again = beginDraft(layerId, nodeId);
    act(() => { store().previewEffectParam(again, 'stdDevX', 7); });
    act(() => { store().commitEffectParamChange(again); });
    expect(result.current!.layers[0]!.effects[0]!.params.stdDevX).toBe(7);
    act(() => store().undo());
    expect(result.current).toBe(store().document);
    expect(result.current!.layers[0]!.effects[0]!.params.stdDevX).toBe(before!.layers[0]!.effects[0]!.params.stdDevX);
  });

  it('releases the held document when the draft goes to conflict, so layer and menu controls see the live one', () => {
    const { layerId, nodeId } = openWithBlur();
    const { result } = renderHook(() => useDocumentExceptEffectPreview());
    const before = store().document;
    const token = beginDraft(layerId, nodeId);
    act(() => { store().previewEffectParam(token, 'stdDevX', 9); });
    expect(result.current).toBe(before);
    // A write to a witnessed field that leaves the document alone flips the draft to conflict.
    act(() => store().selectEffect(null));
    expect(store().effectDraft?.phase).toBe('conflict');
    expect(result.current).toBe(store().document);
    expect(result.current!.layers[0]!.effects[0]!.params.stdDevX).toBe(9);
  });

  it('treats only a transient effect value change as a preview tick', () => {
    const { layerId, nodeId } = openWithBlur();
    const held = store().document!;
    const token = beginDraft(layerId, nodeId);
    store().previewEffectParam(token, 'stdDevX', 3);
    const tick = store().document!;
    expect(sameDocumentExceptEffectPreview(held, tick)).toBe(true);

    const layer = tick.layers[0]!;
    const effect = layer.effects[0]!;
    const withLayer = (patch: object) => ({ ...tick, layers: [{ ...layer, ...patch }] }) as typeof tick;
    // A committed revision, a structural change, or any other field is a real change.
    expect(sameDocumentExceptEffectPreview(held, { ...tick, revision: held.revision + 1 })).toBe(false);
    expect(sameDocumentExceptEffectPreview(held, { ...tick, name: 'Renamed' })).toBe(false);
    expect(sameDocumentExceptEffectPreview(held, withLayer({ opacity: 0.5 }))).toBe(false);
    expect(sameDocumentExceptEffectPreview(held, withLayer({ effects: [] }))).toBe(false);
    expect(sameDocumentExceptEffectPreview(held, withLayer({ effects: [{ ...effect, enabled: !effect.enabled }] }))).toBe(false);
    expect(sameDocumentExceptEffectPreview(held, withLayer({ effects: [{ ...effect, id: 'other' }] }))).toBe(false);
    expect(sameDocumentExceptEffectPreview(held, { ...tick, layers: [] })).toBe(false);
    expect(sameDocumentExceptEffectPreview(held, null)).toBe(false);
    expect(sameDocumentExceptEffectPreview(null, null)).toBe(true);
    store().cancelEffectParamChange(token);
  });
});
