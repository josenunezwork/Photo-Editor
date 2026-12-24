// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { CLIPBOARD_COPY } from '@/lib/clipboard/clipboardCopy';
import { CLIPBOARD_CUT_COPY } from '@/lib/clipboard/clipboardImage';
import { lastCopiedRegion, rememberCopiedRegion } from '@/lib/clipboard/pastePlacement';
import * as encode from '@/lib/export/exportFormats';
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

let write: ReturnType<typeof vi.fn<(items: { items: Record<string, Promise<Blob>> }[]) => Promise<void>>>;
let held: Blob[];
beforeEach(() => {
  rememberCopiedRegion(null);
  vi.spyOn(encode, 'encodePixelsToBlob').mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
  held = [];
  write = vi.fn(async (items) => { held.push(await items[0]!.items['image/png']!); });
  vi.stubGlobal('navigator', { clipboard: { write } });
  vi.stubGlobal('ClipboardItem', class { constructor(readonly items: Record<string, Promise<Blob>>) {} });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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
  expect(held).toHaveLength(0);
});

it.each([[1, CLIPBOARD_CUT_COPY.changedBefore, 0], [2, CLIPBOARD_CUT_COPY.changedBefore, 0], [3, CLIPBOARD_CUT_COPY.changedAfter, 1]] as const)(
  'says so when the photo changes at check %i', async (failAt, message, writes) => {
    let check = 0;
    await expect(cut({ stillCurrent: () => { check += 1; return check < failAt; } })).resolves.toEqual({ copied: false, message, tone: 'info' });
    expect(held).toHaveLength(writes);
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
