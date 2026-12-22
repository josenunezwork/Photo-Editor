// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest';

import { CLIPBOARD_COPY } from '@/lib/clipboard/clipboardCopy';
import { CLIPBOARD_CUT_COPY } from '@/lib/clipboard/clipboardImage';
import { lastCopiedRegion, rememberCopiedRegion } from '@/lib/clipboard/pastePlacement';
import * as clipboardImageWrite from '@/lib/clipboard/clipboardImageWrite';
import * as encode from '@/lib/export/encode';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';

import { copyLayerPixelsForCut } from './cutClipboard';

const layer = createRasterLayer({ id: 'l', name: 'L', width: 2, height: 2, offset: { x: 1, y: 1 } });
const document = createDocument({ id: 'd', name: 'D', width: 4, height: 4, layers: [layer], activeLayerId: 'l' });
const opaque = new Uint8Array(16).fill(255);

function cut(overrides: Partial<Parameters<typeof copyLayerPixelsForCut>[0]> = {}, data = opaque) {
  const read = vi.fn(async () => ({ width: 2, height: 2, data: data.slice() }));
  return copyLayerPixelsForCut({
    compositor: { readLayerPixelsSrgbAsync: read, readLayerRegionPixelsSrgbAsync: read } as never,
    document, layer, stillCurrent: () => true, ...overrides,
  });
}

let write: MockInstance<typeof clipboardImageWrite.copyImageBlobToClipboard>;
beforeEach(() => {
  rememberCopiedRegion(null);
  vi.spyOn(encode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
  write = vi.spyOn(clipboardImageWrite, 'copyImageBlobToClipboard').mockResolvedValue(undefined);
});
afterEach(() => { vi.restoreAllMocks(); });

it('remembers where the cut pixels came from, but not for a scaled cut', async () => {
  await expect(cut()).resolves.toEqual({ copied: true, scale: 1 });
  expect(lastCopiedRegion()).toMatchObject({ documentId: 'd', x: 1, y: 1, w: 2, h: 2 });
  await expect(cut({ requestedScale: 0.5 })).resolves.toEqual({ copied: true, scale: 0.5 });
  expect(lastCopiedRegion()).toBeNull();
});

it('refuses transparent pixels and a selection off the layer without touching the clipboard', async () => {
  await expect(cut({}, new Uint8Array(16))).resolves.toEqual({ copied: false, message: CLIPBOARD_CUT_COPY.empty, tone: 'info' });
  const offLayer = createSelectionFromMask(4, 4, Float32Array.from({ length: 16 }, (_, index) => (index === 0 ? 1 : 0)));
  await expect(cut({ document: { ...document, selection: offLayer } }))
    .resolves.toEqual({ copied: false, message: CLIPBOARD_CUT_COPY.empty, tone: 'info' });
  expect(write).not.toHaveBeenCalled();
});

it.each([[1, CLIPBOARD_CUT_COPY.changedBefore, 0], [2, CLIPBOARD_CUT_COPY.changedBefore, 0], [3, CLIPBOARD_CUT_COPY.changedAfter, 1]] as const)(
  'says so when the photo changes at check %i', async (failAt, message, writes) => {
    let check = 0;
    await expect(cut({ stillCurrent: () => { check += 1; return check < failAt; } })).resolves.toEqual({ copied: false, message, tone: 'info' });
    expect(write).toHaveBeenCalledTimes(writes);
  });

it('says nothing was cut when the clipboard is blocked or fails', async () => {
  write.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
  await expect(cut()).resolves.toEqual({
    copied: false, message: `${CLIPBOARD_CUT_COPY.notCopied} ${CLIPBOARD_COPY.permission}`, tone: 'error',
  });
  write.mockRejectedValueOnce(new Error('too big'));
  await expect(cut()).resolves.toEqual({ copied: false, message: CLIPBOARD_CUT_COPY.notCopied, tone: 'error' });
  expect(lastCopiedRegion()).toBeNull();
});
