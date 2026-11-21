import { describe, expect, it, vi } from 'vitest';

import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { DEFAULT_BATCH_EXPORT_SETTINGS } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';

vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentComposite: vi.fn(),
}));

import { exportConfiguredProjectPhotoDetailed } from './convertBatchExportFile';

describe('exportConfiguredProjectPhotoDetailed', () => {
  it('records measured pixel dimensions from passed-through PNG files rather than stale Library record dimensions', async () => {
    const actualWidth = 320;
    const actualHeight = 180;
    const rgba = new Uint8Array(actualWidth * actualHeight * 4);
    rgba[0] = 200;
    rgba[1] = 100;
    rgba[2] = 37;
    rgba[3] = 1;
    const pngBytes = encodeRgba8PngFastBytes({
      width: actualWidth,
      height: actualHeight,
      data: rgba,
    });
    const onDiskFile = new File([pngBytes], '01-61362GY-A_f1.png', { type: 'image/png' });

    const staleRef: LibraryDocumentRef = {
      id: 'photo-png',
      title: '01-61362GY-A_f1',
      width: 1000,
      height: 1000,
      layerCount: 1,
      thumbnail: null,
      addedAt: 100,
      product: { sku: '61362GY-A' },
      source: {
        kind: 'handle',
        handle: {
          kind: 'file',
          name: '01-61362GY-A_f1.png',
          queryPermission: async () => 'granted',
          getFile: async () => onDiskFile,
        } as unknown as FileSystemFileHandle,
      },
    };

    const result = await exportConfiguredProjectPhotoDetailed(
      staleRef,
      '61362GY-A.png',
      {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        format: 'png',
        longEdgePreset: 'full',
        namingPattern: 'sku',
        sourceChoice: 'originals',
      },
      async () => onDiskFile,
    );

    expect(result).not.toBeNull();
    expect(result?.file.name).toBe('61362GY-A.png');
    expect(result?.width).toBe(actualWidth);
    expect(result?.height).toBe(actualHeight);
    expect(new Uint8Array(await result!.file.arrayBuffer())).toEqual(pngBytes);
  });

  it.each(['edited', 'originals'] as const)('exports the saved head for %s when there is no linked original', async sourceChoice => {
    const saved = { width: 2, height: 1, data: new Uint8Array([12, 34, 56, 255, 200, 190, 180, 37]) };
    vi.mocked(loadProjectDocumentComposite).mockImplementation(async tileId => {
      expect(tileId).toBe('saved-head');
      return saved;
    });
    const snapshot: LibraryDocumentRef = {
      id: 'photo', title: 'Catalogue', width: 2, height: 1, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'saved-head' },
    };
    const resolveSavedFile = vi.fn(async () => null);

    const result = await exportConfiguredProjectPhotoDetailed(snapshot, 'Catalogue.png', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', sourceChoice,
    }, resolveSavedFile);

    expect(resolveSavedFile).not.toHaveBeenCalled();
    expect(result).toMatchObject({ width: saved.width, height: saved.height });
    const decoded = await decodeRgba8Png(new Uint8Array(await result!.file.arrayBuffer()));
    expect(decoded.data).toEqual(saved.data);
  });
});
