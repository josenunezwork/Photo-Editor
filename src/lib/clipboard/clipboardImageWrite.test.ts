import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { attachFastPasteCarrier, beginFastPasteCopy, hasFastPasteCarrier, pendingFastPasteCopy, takeFastPasteCarrier } from './clipboardFastPaste';
import { ImageCopyRefusal, imageCopyInProgress, writeImageToClipboard, type PreparedImageCopy } from './clipboardImageWrite';
import { lastCopiedRegion, rememberCopiedRegion } from './pastePlacement';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

const held: Blob[] = [];
const write = vi.fn(async (items: { items: Record<string, Promise<Blob>> }[]) => {
  held.push(await items[0]!.items['image/png']!);
});
const png = (text: string) => new Blob([text], { type: 'image/png' });
const copyOf = (text: string): PreparedImageCopy => ({ blob: png(text), region: null });

beforeEach(() => {
  held.length = 0;
  write.mockClear();
  rememberCopiedRegion(null);
  vi.stubGlobal('navigator', { clipboard: { write } });
  vi.stubGlobal('ClipboardItem', class { constructor(readonly items: Record<string, Promise<Blob>>) {} });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('starts the write inside the press, before the picture is ready', async () => {
  const picture = deferred<PreparedImageCopy>();
  const written = writeImageToClipboard(picture.promise);
  expect(write).toHaveBeenCalledOnce();
  const region = { documentId: 'd', documentWidth: 2, documentHeight: 2, selectionBounds: null, x: 0, y: 0, w: 2, h: 2 };
  picture.resolve({ blob: png('a'), region });
  await written;
  expect(held).toHaveLength(1);
  expect(lastCopiedRegion()).toBe(region);
  await imageCopyInProgress();
  expect(imageCopyInProgress()).toBeNull();
});

it('leaves the later copy on the clipboard when the earlier one is slower', async () => {
  const slow = deferred<PreparedImageCopy>();
  const first = writeImageToClipboard(slow.promise);
  const second = writeImageToClipboard(Promise.resolve(copyOf('second')));
  const pasted = imageCopyInProgress()!;
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(held).toHaveLength(0);
  slow.resolve(copyOf('first'));
  await Promise.all([first, second]);
  expect(await Promise.all(held.map(blob => blob.text()))).toEqual(['first', 'second']);
  expect(await (await pasted)!.text()).toBe('second');
});

it('reports why a picture was not prepared, copies nothing, and pastes the copy before it', async () => {
  const first = writeImageToClipboard(Promise.resolve(copyOf('first')));
  write.mockImplementationOnce(async (items) => {
    await items[0]!.items['image/png']!.catch(() => { throw new DOMException('blocked', 'NotAllowedError'); });
  });
  const second = writeImageToClipboard(Promise.reject(new ImageCopyRefusal('Nothing there.')));
  const pasted = imageCopyInProgress()!;
  await expect(second).rejects.toThrow('Nothing there.');
  await first;
  expect(held).toHaveLength(1);
  expect(await (await pasted)!.text()).toBe('first');
});

it('keeps what goes with a copy until the next one, and drops it when the clipboard refuses', async () => {
  const seen: string[] = [];
  const keeping = (text: string): Promise<PreparedImageCopy> => Promise.resolve({
    ...copyOf(text), kept: { taken: () => { seen.push(`${text} taken`); }, dropped: () => { seen.push(`${text} dropped`); } },
  });
  await writeImageToClipboard(keeping('layers'));
  write.mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'));
  await expect(writeImageToClipboard(keeping('refused'))).rejects.toThrow('blocked');
  expect(seen).toEqual(['layers taken', 'refused dropped']);
  await writeImageToClipboard(Promise.resolve(copyOf('merged')));
  expect(seen).toEqual(['layers taken', 'refused dropped', 'layers dropped']);
});

it('stops holding pastes and later copies when the browser never answers', async () => {
  vi.useFakeTimers();
  try {
    write.mockImplementationOnce(async (items) => { await items[0]!.items['image/png']; await new Promise(() => {}); });
    void writeImageToClipboard(Promise.resolve(copyOf('unanswered')));
    const pasted = imageCopyInProgress()!;
    const next = writeImageToClipboard(Promise.resolve(copyOf('next')));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pasted).toBeNull();
    await next;
    expect(held).toHaveLength(1);
    expect(imageCopyInProgress()).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('hands an in-flight fast-paste source to the next paste and drops superseded copies', async () => {
  const first = beginFastPasteCopy();
  const firstPending = pendingFastPasteCopy();
  const second = beginFastPasteCopy();
  expect(await firstPending).toBeNull();
  const source = { kind: 'gpu-layer' as const, documentId: 'doc-1', layerId: 'layer-1', sourceRevision: 2, width: 10, height: 8, region: null };
  second.set(source);
  expect(await pendingFastPasteCopy()).toEqual(source);
  const marker = attachFastPasteCarrier(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'pasted.png', { type: 'image/png' }), {
    source,
    fallback: async () => null,
  });
  expect(hasFastPasteCarrier(marker)).toBe(true);
  expect(takeFastPasteCarrier(marker)?.source).toEqual(source);
  expect(hasFastPasteCarrier(marker)).toBe(false);
  expect(takeFastPasteCarrier(marker)).toBeNull();
  first.clear();
  second.clear();
  expect(pendingFastPasteCopy()).toBeNull();
});

it('clears an earlier copy fast-paste slot as soon as a newer clipboard write starts', async () => {
  const first = beginFastPasteCopy();
  const source = { kind: 'gpu-layer' as const, documentId: 'doc-1', layerId: 'layer-1', sourceRevision: 1, width: 4, height: 4, region: null };
  expect(first.set(source)).toBe(true);
  expect(pendingFastPasteCopy()).not.toBeNull();

  const next = deferred<PreparedImageCopy>();
  const writing = writeImageToClipboard(next.promise);
  expect(pendingFastPasteCopy()).toBeNull();
  next.resolve(copyOf('second'));
  await writing;
  first.clear();
});
