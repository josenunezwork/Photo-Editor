import { describe, expect, it, vi } from 'vitest';
import { encodePixelsToBlob, type PixelBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createDocument } from '@/model/Document';
import { COPY } from './marketplaceBatchCopy';
import { runMarketplaceBatchInBrowser, type MarketplaceInputItem } from './marketplaceRun';
import { openDocumentItem, openDocumentResult, type MarketplaceCanvasActions } from './openDocumentSource';

const signal = () => new AbortController().signal;
const composite = (): PixelBuffer => ({ width: 2, height: 1, data: new Uint8Array([1, 2, 3, 8, 4, 5, 6, 255]) });
const document = () => createDocument({ name: 'Photo.png', width: 2, height: 1 });

describe('open document marketplace source', () => {
  it('captures only at load with the latest revision, full resolution and transparency', async () => {
    const source = document(), current = { ...source, revision: 3 };
    const pixels = composite(), abortSignal = signal();
    const capture = vi.fn().mockResolvedValue(pixels);
    const item = openDocumentItem(source, () => current, capture);
    expect(capture).not.toHaveBeenCalled();
    expect(item.identity).toBeUndefined();
    const before = structuredClone(current);
    expect(await item.load(abortSignal)).toEqual({ kind: 'pixels', width: 2, height: 1, rgba: pixels.data });
    expect(capture).toHaveBeenCalledWith({ document: current, revision: 3, scope: 'document', signal: abortSignal });
    expect(current).toEqual(before);
  });
  it.each(['missing', 'replaced', 'aborted', 'oversize'] as const)('refuses %s sources before readback', async kind => {
    const source = document();
    const current = kind === 'missing' ? null : kind === 'replaced' ? { ...source, id: 'other' } : kind === 'oversize' ? { ...source, width: 40_000_001 } : source;
    const controller = new AbortController();
    if (kind === 'aborted') controller.abort();
    const capture = vi.fn().mockResolvedValue(composite());
    await expect(openDocumentItem(source, () => current, capture).load(controller.signal)).rejects.toThrow(kind === 'oversize' ? COPY.sourceTooLarge : COPY.sourceUnavailable);
    expect(capture).not.toHaveBeenCalled();
  });
  it.each(['missing', 'scaled', 'aborted'] as const)('refuses %s readbacks', async kind => {
    const source = document(), controller = new AbortController();
    const capture = vi.fn(async () => {
      if (kind === 'aborted') controller.abort();
      if (kind === 'missing') return null;
      return { ...composite(), width: kind === 'scaled' ? 1 : 2 };
    });
    await expect(openDocumentItem(source, () => source, capture).load(controller.signal)).rejects.toThrow(COPY.sourceUnavailable);
  });
  it('captures again on another run instead of reusing old pixels', async () => {
    const source = document();
    const changed = composite();
    changed.data[0] = 99;
    const capture = vi.fn().mockResolvedValueOnce(composite()).mockResolvedValueOnce(changed);
    const item = openDocumentItem(source, () => source, capture);
    await item.load(signal());
    expect(await item.load(signal())).toEqual({ kind: 'pixels', width: 2, height: 1, rgba: changed.data });
    expect(capture).toHaveBeenCalledTimes(2);
  });
});

describe('current photo in a marketplace run', () => {
  function productPixels(opaque: boolean): PixelBuffer {
    const width = 48, height = 64;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const inside = x >= 12 && x < 36 && y >= 12 && y < 52;
        const edgeAlpha = x === 11 && y >= 12 && y < 52 ? 8 : 0;
        const alpha = opaque || inside ? 255 : edgeAlpha;
        data.set([177, 63, 42, alpha], (y * width + x) * 4);
      }
    }
    return { width, height, data };
  }

  it.each([false, true])('matches disk input for the same pixels (opaque=%s)', async opaque => {
    const pixels = productPixels(opaque);
    const { width, height } = pixels;
    const source = createDocument({ name: 'Current.png', width, height });
    const taggedBlob = await encodePixelsToBlob(pixels, {
      format: 'png', scale: 1, matte: [255, 255, 255], flattenAlpha: false, resolution: source.dpi,
    });
    const readPixels = vi.fn().mockResolvedValue(pixels);
    const current = openDocumentItem(source, () => source, readPixels);
    const disk: MarketplaceInputItem = {
      id: 'disk', name: 'Disk.png', path: 'Disk.png', origin: 'file',
      load: async () => ({ kind: 'bytes', bytes: encodeRgba8Png(pixels) }),
    };
    const tagged: MarketplaceInputItem = {
      id: 'tagged', name: 'Tagged.png', path: 'Tagged.png', origin: 'file',
      load: async () => ({ kind: 'bytes', bytes: new Uint8Array(await taggedBlob.arrayBuffer()) }),
    };
    const result = await runMarketplaceBatchInBrowser([current, disk, tagged], {
      profileIds: ['amazon-main'], walmartMin: null, shadow: 'none',
    }, {}, { signal: signal(), progress: () => {} });

    expect(readPixels).toHaveBeenCalledOnce();
    const expectedSkips = opaque ? [[current.id, 'opaque'], [disk.id, 'opaque']] : [];
    expect(result.skipped.map(({ item, reason }) => [item.id, reason])).toEqual([...expectedSkips, [tagged.id, 'colour-managed']]);
    expect(result.report.summary.checked).toBe(opaque ? 0 : 2);
    if (!opaque) {
      const output = result.files.get('images/amazon-main/Current.png');
      const diskOutput = result.files.get('images/amazon-main/Disk.png');
      expect(output).toBeDefined();
      expect(diskOutput).toBeDefined();
      expect(Buffer.from(await output!.arrayBuffer()).equals(Buffer.from(await diskOutput!.arrayBuffer()))).toBe(true);
    }
  }, 60_000);
});

describe('opening a marketplace result', () => {
  const actions = (canAddDocumentTab = true, opened = true): MarketplaceCanvasActions => ({
    readExportPreviewPixels: vi.fn(), canAddDocumentTab, openFileByMode: vi.fn().mockResolvedValue({ opened }),
  });
  it('opens the produced bytes as a PNG through the normal new-tab path', async () => {
    const port = actions(), blob = new Blob([new Uint8Array([4, 5, 6])]);
    await openDocumentResult(blob, 'photo-amazon-main.png', port);
    expect(port.openFileByMode).toHaveBeenCalledWith(expect.any(File), 'open');
    const file = vi.mocked(port.openFileByMode).mock.calls[0]![0];
    expect(file.name).toBe('photo-amazon-main.png');
    expect(file.type).toBe('image/png');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([4, 5, 6]));
    expect(port.readExportPreviewPixels).not.toHaveBeenCalled();
  });
  it('refuses capacity exhaustion without opening a file', async () => {
    const port = actions(false);
    await expect(openDocumentResult(new Blob(), 'photo.png', port)).rejects.toThrow(COPY.tabLimit);
    expect(port.openFileByMode).not.toHaveBeenCalled();
  });
  it('reports an unsuccessful open instead of claiming success', async () => {
    await expect(openDocumentResult(new Blob(), 'photo.png', actions(true, false))).rejects.toThrow(COPY.openFailed);
  });
});
