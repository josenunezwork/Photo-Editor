// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { useAskBeforeImage } from './AskBeforePreview';
import type { AskBeforeImage } from './askPresentationTypes';

const store = () => useEditorStore.getState();
afterEach(() => {
  cleanup();
  const draft = store().effectDraft;
  if (draft?.phase === 'conflict') store().keepEffectDraftCurrentState(draft.token);
  else if (draft) store().cancelEffectParamChange(draft.token);
  act(() => store().setDocument(null));
  vi.useRealTimers();
});

describe('the before picture across a Properties slider drag', () => {
  it('never reads the mid-drag photo and reads again after an Escape cancel', async () => {
    vi.useFakeTimers();
    act(() => {
      store().setDocument(createBlankDocument(20, 20));
      store().addEffectToActiveLayer('gaussian-blur');
    });
    const reads: number[] = [];
    const capture = vi.fn(async () => {
      reads.push(store().document!.layers[0]!.effects[0]!.params.stdDevX as number);
      const picture: AskBeforeImage = { image: { close: vi.fn() } as unknown as ImageBitmap, width: 20, height: 20,
        placement: { left: 0, top: 0, width: 20, height: 20 }, isCurrent: () => true };
      return picture;
    });
    const view = renderHook(() => useAskBeforeImage(capture, true));
    const startValue = store().document!.layers[0]!.effects[0]!.params.stdDevX;

    // The drag starts before the pending read's timer fires.
    const layerId = store().activeLayerId!;
    const nodeId = store().document!.layers[0]!.effects[0]!.id;
    const draft = store().beginEffectParamChange(layerId, nodeId, 'param');
    if (draft.status !== 'started') throw new Error('Expected draft');
    act(() => { expect(store().previewEffectParam(draft.token, 'stdDevX', 42).status).toBe('previewed'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(capture).not.toHaveBeenCalled();

    act(() => { expect(store().cancelEffectParamChange(draft.token).status).toBe('cancelled'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(reads).toEqual([startValue]);
    expect(view.result.current).not.toBeNull();
  });
});
