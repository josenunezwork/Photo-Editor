// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { writeImageToClipboard, type PreparedImageCopy } from '@/lib/clipboard/clipboardImageWrite';

import { useCanvasKeyboardInteraction, type CanvasKeyboardInteractionPorts } from './useCanvasKeyboardInteraction';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

afterEach(() => { vi.unstubAllGlobals(); });

function paste(file: File): void {
  const event = new Event('paste', { cancelable: true });
  Object.assign(event, { clipboardData: { files: [file], items: [] } });
  window.dispatchEvent(event);
}

it('pastes the copy still being made, not what the clipboard held before it', async () => {
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
    clipboard: { write: async (items: { items: Record<string, Promise<Blob>> }[]) => { await items[0]!.items['image/png']; } },
  }));
  vi.stubGlobal('ClipboardItem', class { constructor(readonly items: Record<string, Promise<Blob>>) {} });
  let view = { document: { id: 'a' }, hubOpen: false };
  const openImage = vi.fn(async (_file: File, _mode: 'open' | 'place') => {});
  const showError = vi.fn();
  renderHook(() => useCanvasKeyboardInteraction({
    isAutomationWorkspaceTarget: () => false, isEditableTarget: () => false, getViewState: () => view, openImage, showError,
  } as unknown as CanvasKeyboardInteractionPorts));
  const old = new File(['old picture'], 'old.png', { type: 'image/png' });

  const picture = deferred<PreparedImageCopy>();
  const copying = writeImageToClipboard(picture.promise);
  paste(old);
  expect(openImage).not.toHaveBeenCalled();
  picture.resolve({ blob: new Blob(['new'], { type: 'image/png' }), region: null });
  await copying;
  await vi.waitFor(() => { expect(openImage).toHaveBeenCalledOnce(); });
  expect(openImage.mock.calls[0]![0].size).toBe(3);

  // A copy that fails leaves the old clipboard, so the paste takes that.
  const failing = writeImageToClipboard(Promise.reject(new Error('no')));
  paste(old);
  await expect(failing).rejects.toThrow('no');
  await vi.waitFor(() => { expect(openImage).toHaveBeenCalledTimes(2); });
  expect(openImage.mock.calls[1]![0].size).toBe(old.size);

  // Another photo came forward meanwhile: it is not the one the person pasted into.
  const second = writeImageToClipboard(Promise.resolve({ blob: new Blob(['b']), region: null }));
  paste(old);
  view = { document: { id: 'b' }, hubOpen: false };
  await second;
  await vi.waitFor(() => { expect(showError).toHaveBeenCalledOnce(); });
  expect(openImage).toHaveBeenCalledTimes(2);
});
