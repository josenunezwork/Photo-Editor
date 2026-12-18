// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  useAskDiscardedDraft,
  type AskDiscardedBitmap,
  type AskDiscardedDraft,
  type UseAskDiscardedDraftOptions,
} from './useAskDiscardedDraft';

afterEach(cleanup);

function mockBitmap(): AskDiscardedBitmap & { readonly close: ReturnType<typeof vi.fn> } {
  return { close: vi.fn() };
}

function makeDraft(
  draftId: string,
  overrides: Partial<AskDiscardedDraft> = {},
): AskDiscardedDraft {
  const frameBitmap = mockBitmap();
  const auxBitmap = mockBitmap();
  return {
    draftId,
    frame: frameBitmap,
    bitmaps: [auxBitmap],
    versions: [{ id: `${draftId}-v1` }, { id: `${draftId}-v2` }],
    selection: { selectedId: `${draftId}-v2` },
    ...overrides,
  };
}

describe('useAskDiscardedDraft', () => {
  it('discard then bring back yields the same draft id, frame, versions, and selection without closing bitmaps', () => {
    const frame = mockBitmap();
    const extra = mockBitmap();
    const onRelease = vi.fn();
    const draft = makeDraft('draft-1', { frame, bitmaps: [extra], onRelease });

    const { result, unmount } = renderHook(() => useAskDiscardedDraft());
    expect(result.current.discarded).toBeNull();
    expect(result.current.bringBack()).toBeNull();

    act(() => {
      result.current.discard(draft);
    });
    expect(result.current.discarded).toBe(draft);

    let restored: AskDiscardedDraft | null = null;
    act(() => {
      restored = result.current.bringBack();
    });
    expect(restored).toBe(draft);
    expect(restored!.draftId).toBe('draft-1');
    expect(restored!.frame).toBe(frame);
    expect(restored!.versions).toBe(draft.versions);
    expect(restored!.selection).toBe(draft.selection);
    expect(result.current.discarded).toBeNull();
    expect(result.current.bringBack()).toBeNull();
    expect(frame.close).not.toHaveBeenCalled();
    expect(extra.close).not.toHaveBeenCalled();
    expect(onRelease).not.toHaveBeenCalled();

    // Unmounting after bringBack must not close bitmaps owned by the restored draft.
    unmount();
    expect(frame.close).not.toHaveBeenCalled();
    expect(extra.close).not.toHaveBeenCalled();
    expect(onRelease).not.toHaveBeenCalled();
  });

  it('releases the slot and closes its bitmaps when a new request is sent', () => {
    const frame = mockBitmap();
    const extra = mockBitmap();
    const onRelease = vi.fn();
    const draft = makeDraft('draft-req', { frame, bitmaps: [extra], onRelease });

    const { result, rerender } = renderHook(
      (props: UseAskDiscardedDraftOptions) => useAskDiscardedDraft(props),
      { initialProps: { active: true, sourceKey: 'doc-1:1', requestKey: 1 } },
    );

    act(() => {
      result.current.discard(draft);
    });
    expect(result.current.discarded).toBe(draft);

    rerender({ active: true, sourceKey: 'doc-1:1', requestKey: 2 });

    expect(result.current.discarded).toBeNull();
    expect(result.current.bringBack()).toBeNull();
    expect(frame.close).toHaveBeenCalledOnce();
    expect(extra.close).toHaveBeenCalledOnce();
    expect(onRelease).toHaveBeenCalledOnce();
  });

  it('releases the slot and closes its bitmaps when the source photo changes', () => {
    const image = mockBitmap();
    const draft = makeDraft('draft-src', { frame: { image, width: 100, height: 80 }, bitmaps: [] });

    const { result, rerender } = renderHook(
      (props: UseAskDiscardedDraftOptions) => useAskDiscardedDraft(props),
      { initialProps: { active: true, sourceKey: 'doc-1:1', requestKey: 1 } },
    );

    act(() => {
      result.current.discard(draft);
    });
    expect(result.current.discarded).toBe(draft);

    rerender({ active: true, sourceKey: 'doc-1:2', requestKey: 1 });

    expect(result.current.discarded).toBeNull();
    expect(result.current.bringBack()).toBeNull();
    expect(image.close).toHaveBeenCalledOnce();
  });

  it('releases the slot when another photo opens, even when both photos have no edits (same empty revision key)', () => {
    const image = mockBitmap();
    const draft = makeDraft('draft-photo-a', { frame: { image, width: 100, height: 80 }, bitmaps: [] });
    const { result, rerender } = renderHook(
      (props: UseAskDiscardedDraftOptions) => useAskDiscardedDraft(props),
      { initialProps: { active: true, sourceKey: null, documentKey: 'photo-a', requestKey: 1 } as UseAskDiscardedDraftOptions },
    );
    act(() => { result.current.discard(draft); });
    rerender({ active: true, sourceKey: null, documentKey: 'photo-b', requestKey: 1 });
    expect(result.current.discarded).toBeNull();
    expect(result.current.bringBack()).toBeNull();
    expect(image.close).toHaveBeenCalledOnce();
  });

  it('releases the slot and closes its bitmaps when Ask ends (active false or unmount)', () => {
    const firstFrame = mockBitmap();
    const firstOnRelease = vi.fn();
    const firstDraft = makeDraft('draft-end-active', { frame: firstFrame, bitmaps: [], onRelease: firstOnRelease });

    const { result, rerender, unmount } = renderHook(
      (props: UseAskDiscardedDraftOptions) => useAskDiscardedDraft(props),
      { initialProps: { active: true, sourceKey: 'doc-1:1', requestKey: 1 } },
    );

    act(() => {
      result.current.discard(firstDraft);
    });
    rerender({ active: false, sourceKey: 'doc-1:1', requestKey: 1 });

    expect(result.current.discarded).toBeNull();
    expect(result.current.bringBack()).toBeNull();
    expect(firstFrame.close).toHaveBeenCalledOnce();
    expect(firstOnRelease).toHaveBeenCalledOnce();

    // Reactivate Ask, discard another draft, then end Ask via unmount.
    rerender({ active: true, sourceKey: 'doc-1:1', requestKey: 1 });
    const secondFrame = mockBitmap();
    const secondOnRelease = vi.fn();
    act(() => {
      result.current.discard(makeDraft('draft-end-unmount', { frame: secondFrame, bitmaps: [], onRelease: secondOnRelease }));
    });
    expect(result.current.discarded?.draftId).toBe('draft-end-unmount');

    unmount();
    expect(secondFrame.close).toHaveBeenCalledOnce();
    expect(secondOnRelease).toHaveBeenCalledOnce();
  });

  it('replaces the slot on a second discard and closes the previous draft bitmaps', () => {
    const firstFrame = mockBitmap();
    const firstExtra = mockBitmap();
    const firstOnRelease = vi.fn();
    const first = makeDraft('draft-old', { frame: firstFrame, bitmaps: [firstExtra], onRelease: firstOnRelease });

    const secondFrame = mockBitmap();
    const secondExtra = mockBitmap();
    const secondOnRelease = vi.fn();
    const second = makeDraft('draft-new', { frame: secondFrame, bitmaps: [secondExtra], onRelease: secondOnRelease });

    const { result } = renderHook(() => useAskDiscardedDraft());

    act(() => {
      result.current.discard(first);
    });
    act(() => {
      result.current.discard(second);
    });

    expect(firstFrame.close).toHaveBeenCalledOnce();
    expect(firstExtra.close).toHaveBeenCalledOnce();
    expect(firstOnRelease).toHaveBeenCalledOnce();
    expect(secondFrame.close).not.toHaveBeenCalled();
    expect(secondExtra.close).not.toHaveBeenCalled();
    expect(secondOnRelease).not.toHaveBeenCalled();
    expect(result.current.discarded).toBe(second);

    let restored: AskDiscardedDraft | null = null;
    act(() => {
      restored = result.current.bringBack();
    });
    expect(restored).toBe(second);
  });

  it('deduplicates shared bitmap references on release and discards safely when inactive', () => {
    const shared = mockBitmap();
    const draft = makeDraft('draft-shared', { frame: shared, bitmaps: [shared, shared] });

    const { result, rerender } = renderHook(
      (props: UseAskDiscardedDraftOptions) => useAskDiscardedDraft(props),
      { initialProps: { active: true } },
    );

    act(() => {
      result.current.discard(draft);
    });
    act(() => {
      result.current.release();
    });
    expect(result.current.discarded).toBeNull();
    expect(shared.close).toHaveBeenCalledOnce();

    // Discarding while Ask is inactive immediately closes bitmaps and leaves the slot empty.
    rerender({ active: false });
    const inactiveBitmap = mockBitmap();
    act(() => {
      result.current.discard(makeDraft('draft-inactive', { frame: inactiveBitmap, bitmaps: [] }));
    });
    expect(result.current.discarded).toBeNull();
    expect(inactiveBitmap.close).toHaveBeenCalledOnce();
  });
});
