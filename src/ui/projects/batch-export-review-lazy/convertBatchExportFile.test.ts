import { describe, expect, it } from 'vitest';

import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { DEFAULT_BATCH_EXPORT_SETTINGS } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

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
      'proj-1',
      staleRef,
      '61362GY-A.png',
      {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        format: 'png',
        longEdgePreset: 'full',
        namingPattern: 'sku',
        sourceChoice: 'originals',
      },
      {} as CanvasActions,
      async () => onDiskFile,
    );

    expect(result).not.toBeNull();
    expect(result?.file.name).toBe('61362GY-A.png');
    expect(result?.width).toBe(actualWidth);
    expect(result?.height).toBe(actualHeight);
    expect(new Uint8Array(await result!.file.arrayBuffer())).toEqual(pngBytes);
  });
});
