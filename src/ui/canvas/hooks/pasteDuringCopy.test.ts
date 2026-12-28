// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { clearLastCopiedImage, imageCopyInProgress, lastCopiedImage, writeImageToClipboard, type PreparedImageCopy } from '@/lib/clipboard/clipboardImageWrite';
import { readImageFileFromClipboard } from '@/ui/canvas/canvasProjectionAndClipboard';

import { useCanvasKeyboardInteraction, type CanvasKeyboardInteractionPorts } from './useCanvasKeyboardInteraction';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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

it('turns a Space that went to the button just clicked into a pan once the pointer is on the photo', () => {
  const photo = document.body.appendChild(document.createElement('canvas'));
  const button = document.body.appendChild(document.createElement('button'));
  const spacePressedRef = { current: false };
  const ports = {
    isAutomationWorkspaceTarget: () => false, isEditableTarget: () => false, isCanvasPointerTarget: (target: EventTarget | null) => target === photo,
    getViewState: () => ({ document: { id: 'a' }, hubOpen: false }), setSpacePanning: () => {}, spacePressedRef,
  } as unknown as CanvasKeyboardInteractionPorts;
  renderHook(() => useCanvasKeyboardInteraction(ports));
  const point = (type: string, target: Element) => target.dispatchEvent(new MouseEvent(type, { bubbles: true }));

  point('pointerdown', button);
  button.focus();
  button.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'Space', key: ' ' }));
  expect(spacePressedRef.current).toBe(false);
  point('pointerover', photo);
  expect(spacePressedRef.current).toBe(true);
  // A button that kept the key would act when it comes up.
  expect(document.activeElement).not.toBe(button);
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ' }));
  expect(spacePressedRef.current).toBe(false);
});

it('falls back to the in-app copy only when clipboard read is blocked, never overriding non-image system clipboard data', async () => {
  clearLastCopiedImage();
  const read = vi.fn();
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
    clipboard: {
      write: async (items: { items: Record<string, Promise<Blob>> }[]) => { await items[0]!.items['image/png']; },
      read,
    },
  }));
  vi.stubGlobal('ClipboardItem', class { constructor(readonly items: Record<string, Promise<Blob>>) {} });

  await writeImageToClipboard(Promise.resolve({ blob: new Blob(['in-app'], { type: 'image/png' }), region: null }));
  await imageCopyInProgress();

  // Blocked clipboard.read() falls back to the in-app PNG.
  read.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
  const blocked = await readImageFileFromClipboard();
  expect(blocked?.size).toBe(6);

  // Erasing workspace data drops the in-memory clipboard fallback.
  window.dispatchEvent(new Event('gimpshop:workspace-erase'));
  expect(lastCopiedImage()).toBeNull();
  await writeImageToClipboard(Promise.resolve({ blob: new Blob(['in-app'], { type: 'image/png' }), region: null }));
  await imageCopyInProgress();

  // Successful clipboard.read() with plain text must return null and drop the stale in-app copy.
  read.mockResolvedValueOnce([{ types: ['text/plain'], getType: async () => ({ text: async () => 'hello world' }) }]);
  expect(await readImageFileFromClipboard()).toBeNull();
  expect(lastCopiedImage()).toBeNull();

  // Paste event carrying non-image HTML payload must not paste a stale in-app copy.
  await writeImageToClipboard(Promise.resolve({ blob: new Blob(['in-app-2'], { type: 'image/png' }), region: null }));
  await imageCopyInProgress();
  const openImage = vi.fn(async () => {});
  const showNoImage = vi.fn();
  renderHook(() => useCanvasKeyboardInteraction({
    isAutomationWorkspaceTarget: () => false, isEditableTarget: () => false,
    getViewState: () => ({ document: { id: 'a' }, hubOpen: false }), openImage, showError: vi.fn(), showNoImage,
  } as unknown as CanvasKeyboardInteractionPorts));
  const htmlPaste = new Event('paste', { cancelable: true });
  Object.assign(htmlPaste, {
    clipboardData: { files: [], items: [{ kind: 'string', type: 'text/html' }], types: ['text/html'], getData: () => '' },
  });
  window.dispatchEvent(htmlPaste);
  expect(openImage).not.toHaveBeenCalled();
  expect(showNoImage).toHaveBeenCalledOnce();
  expect(lastCopiedImage()).toBeNull();
});
