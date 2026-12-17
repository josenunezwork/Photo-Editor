// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  ASK_REFERENCE_UNUSED_AFTER_MS,
  clearAskReference,
  handoffAskReferenceOnSubmit,
  peekAskReference,
  readAskReferenceImageDimensions,
  resetAskReferenceAttachmentState,
  stageAskReference,
  takeAskReference,
  useAskReferenceUnused,
  useStagedAskReference,
  type AskReferenceAttachment,
} from './askReferenceAttachmentState';

function attachment(name: string, width = 256, height = 128): AskReferenceAttachment {
  return { file: new File(['x'], name, { type: 'image/png' }), name, width, height };
}

/** The 24 leading bytes of a PNG: signature, IHDR length and tag, then width and height. */
function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

afterEach(() => {
  act(() => useEditorStore.setState({ document: null }));
  resetAskReferenceAttachmentState();
});

describe('Ask reference attachment state', () => {
  it('holds at most one reference per document and replaces it on a second stage', () => {
    const staged = renderHook(({ id }) => useStagedAskReference(id), { initialProps: { id: 'doc-1' as string | null } });
    const first = attachment('first.png');
    const second = attachment('second.png');
    act(() => stageAskReference('doc-1', first));
    expect(staged.result.current?.name).toBe('first.png');
    act(() => stageAskReference('doc-1', second));
    expect(staged.result.current?.name).toBe('second.png');
    staged.rerender({ id: 'doc-2' });
    expect(staged.result.current).toBeNull();
    staged.rerender({ id: 'doc-1' });
    act(() => clearAskReference('doc-1'));
    expect(staged.result.current).toBeNull();
  });

  it('hands a submitted reference to exactly one take for the same words, and never an unsent one', () => {
    const staged = renderHook(() => useStagedAskReference('doc-1'));
    act(() => stageAskReference('doc-1', attachment('logo.png')));
    // A reference that was never sent belongs to the composer, not to the engine.
    expect(peekAskReference('doc-1', 'Place our logo')).toBeNull();
    expect(takeAskReference('doc-1', 'Place our logo')).toBeNull();
    act(() => handoffAskReferenceOnSubmit('doc-1', 'Place our logo'));
    // The pill stays until the engine takes the image.
    expect(staged.result.current?.name).toBe('logo.png');
    expect(peekAskReference('doc-1', 'Different words')).toBeNull();
    expect(peekAskReference('doc-2', 'Place our logo')).toBeNull();
    expect(peekAskReference('doc-1', '  Place our logo ')?.name).toBe('logo.png');
    expect(takeAskReference('doc-1', 'Place our logo')?.name).toBe('logo.png');
    expect(takeAskReference('doc-1', 'Place our logo')).toBeNull();
  });

  it('clears the pill only when taken, flags it unused after the wait otherwise, and a late take still clears it', () => {
    vi.useFakeTimers();
    try {
      const staged = renderHook(() => ({ attached: useStagedAskReference('doc-1'), unused: useAskReferenceUnused('doc-1') }));
      act(() => stageAskReference('doc-1', attachment('logo.png')));
      act(() => handoffAskReferenceOnSubmit('doc-1', 'Place our logo'));
      act(() => { vi.advanceTimersByTime(ASK_REFERENCE_UNUSED_AFTER_MS - 1); });
      expect(staged.result.current).toMatchObject({ unused: false, attached: { name: 'logo.png' } });
      act(() => { vi.advanceTimersByTime(1); });
      expect(staged.result.current).toMatchObject({ unused: true, attached: { name: 'logo.png' } });
      // A slow engine panel still takes it, and then the pill and the line both go.
      act(() => { expect(takeAskReference('doc-1', 'Place our logo')?.name).toBe('logo.png'); });
      expect(staged.result.current).toEqual({ attached: null, unused: false });
      // A send without an attachment carries nothing.
      act(() => handoffAskReferenceOnSubmit('doc-1', 'Place our logo'));
      expect(peekAskReference('doc-1', 'Place our logo')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('take leaves a newer staged image in place', () => {
    const staged = renderHook(() => useStagedAskReference('doc-1'));
    act(() => stageAskReference('doc-1', attachment('logo.png')));
    act(() => handoffAskReferenceOnSubmit('doc-1', 'Place our logo'));
    act(() => stageAskReference('doc-1', attachment('badge.png')));
    // Staging again replaces the hand-off, so the old words take nothing and the new pill stays.
    expect(takeAskReference('doc-1', 'Place our logo')).toBeNull();
    expect(staged.result.current?.name).toBe('badge.png');
  });

  it('clears both the staged and the submitted reference when the open document changes, and never brings them back', () => {
    const one = createBlankDocument(8, 8, 'One');
    const two = createBlankDocument(8, 8, 'Two');
    act(() => useEditorStore.setState({ document: one }));
    const staged = renderHook(() => useStagedAskReference(one.id));
    act(() => stageAskReference(one.id, attachment('logo.png')));
    act(() => handoffAskReferenceOnSubmit(one.id, 'Place our logo'));
    act(() => stageAskReference(one.id, attachment('badge.png')));
    expect(staged.result.current?.name).toBe('badge.png');
    act(() => useEditorStore.setState({ document: two }));
    act(() => useEditorStore.setState({ document: one }));
    expect(staged.result.current).toBeNull();
    expect(takeAskReference(one.id, 'Place our logo')).toBeNull();
  });

  it('reads a PNG size on the device and refuses files that are not images', async () => {
    expect(await readAskReferenceImageDimensions(new File([pngHeader(640, 320) as BlobPart], 'badge.png', { type: 'image/png' }))).toEqual({ width: 640, height: 320 });
    expect(await readAskReferenceImageDimensions(new File(['hello'], 'notes.txt', { type: 'text/plain' }))).toBeNull();
    expect(await readAskReferenceImageDimensions(new File([], 'empty.png', { type: 'image/png' }))).toBeNull();
  });
});
