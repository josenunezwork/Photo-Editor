// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { askStarterModelKey } from '@/ui/canvas/agent/partner/askStarterThumbnails';
import type { CreativePartnerCanvasSessionV1, CreativePartnerStarterThumbnailsJobV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';

import { useAskStarterThumbnails } from './useAskStarterThumbnails';

const store = () => useEditorStore.getState();
afterEach(() => {
  cleanup();
  const draft = store().effectDraft;
  if (draft?.phase === 'conflict') store().keepEffectDraftCurrentState(draft.token);
  else if (draft) store().cancelEffectParamChange(draft.token);
  act(() => store().setDocument(null));
  vi.useRealTimers();
});

describe('starter thumbnails across a Properties slider drag', () => {
  it('renders nothing mid-drag and retries the stale batch after an Escape cancel', () => {
    vi.useFakeTimers();
    act(() => {
      store().setDocument(createBlankDocument(20, 20));
      store().addEffectToActiveLayer('gaussian-blur');
    });
    const jobs: CreativePartnerStarterThumbnailsJobV1[] = [];
    // A batch that never answers: the host drops it as stale once the drag's first tick changes the live photo.
    const session = {
      peekStarterThumbnailKey: () => askStarterModelKey(store().document!),
      renderStarterThumbnails: (job: CreativePartnerStarterThumbnailsJobV1) => { jobs.push(job); return Promise.resolve(); },
    } as unknown as CreativePartnerCanvasSessionV1;
    renderHook(() => useAskStarterThumbnails({ active: true, startersVisible: true, area: false, measuredEnhance: null, session }));
    expect(jobs).toHaveLength(1);

    const layerId = store().activeLayerId!;
    const nodeId = store().document!.layers[0]!.effects[0]!.id;
    const draft = store().beginEffectParamChange(layerId, nodeId, 'param');
    if (draft.status !== 'started') throw new Error('Expected draft');
    for (let tick = 1; tick <= 5; tick += 1) {
      act(() => { expect(store().previewEffectParam(draft.token, 'stdDevX', tick).status).toBe('previewed'); });
      act(() => { vi.advanceTimersByTime(100); });
    }
    expect(jobs).toHaveLength(1);

    act(() => { expect(store().cancelEffectParamChange(draft.token).status).toBe('cancelled'); });
    act(() => { vi.advanceTimersByTime(100); });
    expect(jobs).toHaveLength(2);
    expect(jobs[1]!.signal.aborted).toBe(false);
  });
});

describe('starter thumbnails across an edit to the same photo', () => {
  it('keeps the ranking and plain photo, so the labelled tiles stay in place while the new looks render', async () => {
    vi.useFakeTimers();
    act(() => { store().setDocument(createBlankDocument(20, 20)); });
    const jobs: CreativePartnerStarterThumbnailsJobV1[] = [];
    const session = {
      peekStarterThumbnailKey: () => askStarterModelKey(store().document!),
      renderStarterThumbnails: (job: CreativePartnerStarterThumbnailsJobV1) => { jobs.push(job); return Promise.resolve(); },
    } as unknown as CreativePartnerCanvasSessionV1;
    const hook = renderHook(() => useAskStarterThumbnails({ active: true, startersVisible: true, area: false, measuredEnhance: null, session }));
    expect(hook.result.current.starterThumbnails?.ranked).toBeUndefined();
    const ranked = ['vintage', 'enhance'];
    await act(async () => {
      jobs[0]!.onPlain?.('data:plain');
      jobs[0]!.onRanked?.(ranked);
      jobs[0]!.onFacts?.({ transparent: false, backdrop: 'white' });
      jobs[0]!.onLook?.('vintage', 'data:vintage');
      await Promise.resolve();
    });
    expect(hook.result.current.starterThumbnails?.ranked).toEqual(ranked);

    act(() => { store().addEffectToActiveLayer('gaussian-blur'); });
    act(() => { vi.advanceTimersByTime(100); });
    expect(jobs).toHaveLength(2);
    const view = hook.result.current.starterThumbnails!;
    // A fresh batch for the edited photo, but the grid still has an order: no unlabelled placeholders, nothing moves.
    expect(view.ranked).toEqual(ranked);
    expect(view.plainUrl).toBe('data:plain');
    expect(view.facts).toEqual({ transparent: false, backdrop: 'white' });
    expect(view.looks).toEqual({});
  });
});
