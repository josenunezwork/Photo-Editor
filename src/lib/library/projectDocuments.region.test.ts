import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PixelBuffer } from '@/lib/export/encode';
import { createBlankDocument } from '@/model/Document';

import {
  loadProjectDocumentCompositeRegion,
  saveProjectDocumentSnapshot,
} from './projectDocuments';

function gradientBuffer(width: number, height: number): PixelBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = x % 256;
      data[i + 1] = y % 256;
      data[i + 2] = (x + y) % 256;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('loadProjectDocumentCompositeRegion', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  it('extracts exact 1:1 native pixel sub-rectangles from a stored snapshot composite', async () => {
    const doc = createBlankDocument(64, 48, 'shoe');
    const composite = gradientBuffer(64, 48);
    const tileDocumentId = await saveProjectDocumentSnapshot({
      document: doc,
      fidelity: 'flattened',
      composite,
      readLayerPixels: () => null,
    });
    expect(tileDocumentId).toBeTruthy();

    const region = await loadProjectDocumentCompositeRegion(tileDocumentId!, {
      x: 12,
      y: 10,
      width: 16,
      height: 14,
    });
    expect(region).not.toBeNull();
    expect(region?.x).toBe(12);
    expect(region?.y).toBe(10);
    expect(region?.pixels.width).toBe(16);
    expect(region?.pixels.height).toBe(14);
    expect(region?.pixels.data[0]).toBe(12);
    expect(region?.pixels.data[1]).toBe(10);
    expect(region?.pixels.data[2]).toBe(22);
    expect(region?.pixels.data[3]).toBe(255);
  });
});
