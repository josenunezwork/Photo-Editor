import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { summarizePhotoForBrandMarks } from '@/lib/marketplace/brandMarks';
import type { LibraryDocumentRef } from './types';

const ports = vi.hoisted(() => ({
  linkedReads: [] as string[],
  bitmaps: [] as Blob[],
  fitted: null as null | { pixels: { width: number; height: number; data: Uint8ClampedArray } },
}));
// Every linked read is recorded by source kind; the real read still runs.
vi.mock('./linkedSource', async importActual => {
  const actual = await importActual<typeof import('./linkedSource')>();
  return { ...actual, readLinkedFile: (source: LibraryDocumentRef['source'], options: never) => {
    ports.linkedReads.push(source.kind);
    return actual.readLinkedFile(source, options);
  } };
});
vi.mock('./projectDocuments', () => ({
  loadProjectDocumentFittedComposite: async () => ports.fitted,
  projectDocumentToFile: async () => null,
}));
// The production prep path decodes the verified folder File once via readProjectMethodPixels and derives brand marks in memory.
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', () => ({
  readProjectMethodPixels: async (input: { file?: File }) => {
    if (!input.file) return { width: 8, height: 8, rgba: new Uint8Array(256) };
    const decoded = await decodePngPixels(new Uint8Array(await input.file.arrayBuffer()));
    return { width: decoded.width, height: decoded.height, rgba: decoded.data };
  },
  readProjectMethodSource: async () => { throw new Error('a folder photo never reaches the host reader'); },
}));
vi.mock('@/lib/automation/generalImage/methodSampleProof', () => ({
  methodSampleWitness: async () => ({ originalByteDigest: 'folder-hash', pixelDigest: 'pixels' }),
}));
vi.mock('@/lib/automation/generalImage/methodLocalSubject', () => ({
  deriveClassicalSubject: () => ({ hasAlpha: false, busy: false, workingAlpha: null, evidence: { reason: 'quiet', alpha: null } }),
  localObjectModelMayAnswer: () => false,
}));
vi.mock('./projectPhotoPrepSubject', () => ({ assessProjectSampleSubject: () => ({ kind: 'stub' }) }));
vi.mock('./photoMeasurementWorker', () => ({ measurePhotoMessage: async () => null }));
vi.mock('./projectThumbnailRender', () => ({ renderProjectThumbnail: async () => null }));

import { decodeProjectPhotoForBrandMarks } from './projectPhotoBrandRaster';
import { prepareProjectPhoto } from './projectPhotoPrep.worker';

/** A noisy mid-grey photo with a striped dark mark planted in its top-left corner. */
function markedPhoto(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const mark = x >= 16 && x < 76 && y >= 16 && y < 46;
      const v = mark ? ((x + y) % 7 < 4 ? 20 : 235) : 120 + ((x * 31 + y * 17) % 23);
      rgba[i] = v; rgba[i + 1] = mark ? v : v + 10; rgba[i + 2] = mark ? 40 : v - 10; rgba[i + 3] = 255;
    }
  }
  return encodeRgba8Png({ width, height, data: rgba } as never);
}

const pngFile = (bytes: Uint8Array, name = 'photo.png') => new File([bytes as BlobPart], name, { type: 'image/png' });

/** The same PNG with its IHDR claiming `width` x `height` (the fast probe reads only the header). */
function claimedSize(bytes: Uint8Array, width: number, height: number): Uint8Array {
  const copy = bytes.slice();
  const view = new DataView(copy.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return copy;
}

const folderRef = { source: { kind: 'folder', grantId: 'grant', path: 'shop/photo.png' } } as unknown as Pick<LibraryDocumentRef, 'source'>;
const fakeHandle = (permission: string, file: File) => ({
  queryPermission: vi.fn(async () => permission), requestPermission: vi.fn(), getFile: vi.fn(async () => file),
}) as unknown as FileSystemFileHandle;

beforeEach(() => {
  ports.linkedReads.length = 0;
  ports.bitmaps.length = 0;
  ports.fitted = null;
  // A PNG-only createImageBitmap and a 2D context that copies (nearest) the bitmap: no browser codec in this test.
  vi.stubGlobal('createImageBitmap', vi.fn(async (blob: Blob) => {
    ports.bitmaps.push(blob);
    const pixels = await decodePngPixels(new Uint8Array(await blob.arrayBuffer()));
    return { width: pixels.width, height: pixels.height, pixels, close: () => undefined };
  }));
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() {
      const out = new Uint8ClampedArray(this.width * this.height * 4);
      const { width, height } = this;
      return {
        drawImage(bitmap: { width: number; height: number; pixels: { data: Uint8Array } }, _x: number, _y: number, w: number, h: number) {
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const sx = Math.min(bitmap.width - 1, Math.floor(x * bitmap.width / w));
              const sy = Math.min(bitmap.height - 1, Math.floor(y * bitmap.height / h));
              out.set(bitmap.pixels.data.subarray((sy * bitmap.width + sx) * 4, (sy * bitmap.width + sx) * 4 + 4), (y * width + x) * 4);
            }
          }
        },
        getImageData: () => ({ width, height, data: out }),
      };
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('folder photos: the verified File only', () => {
  it('decodes a verified 600x400 folder File to a learn raster with a brand summary, without reading the folder', async () => {
    const file = pngFile(markedPhoto(600, 400));
    const raster = await decodeProjectPhotoForBrandMarks(folderRef, file);
    expect(raster).toMatchObject({ width: 600, height: 400 });
    expect(raster!.rgba.byteLength).toBe(600 * 400 * 4);
    const summary = summarizePhotoForBrandMarks(raster!);
    expect(summary).toMatchObject({ width: 600, height: 400 });
    expect(summary.fingerprint.byteLength).toBeGreaterThan(0);
    expect(ports.bitmaps).toEqual([file]);
    expect(ports.linkedReads).toEqual([]);
  });

  it('returns null, as main does, for a folder ref without a File (the method batch worker\'s call)', async () => {
    expect(await decodeProjectPhotoForBrandMarks(folderRef)).toBeNull();
    expect(ports.bitmaps).toEqual([]);
    expect(ports.linkedReads).toEqual([]);
  });

  it('returns null for a File over the pixel cap without decoding it', async () => {
    const file = pngFile(claimedSize(markedPhoto(64, 64), 10_000, 7_000));
    expect(await decodeProjectPhotoForBrandMarks(folderRef, file)).toBeNull();
    expect(ports.bitmaps).toEqual([]);
  });

  it('returns null for an undecodable File and for a 16x16 File', async () => {
    expect(await decodeProjectPhotoForBrandMarks(folderRef, pngFile(new Uint8Array([1, 2, 3, 4]), 'junk.png'))).toBeNull();
    expect(await decodeProjectPhotoForBrandMarks(folderRef, pngFile(markedPhoto(16, 16)))).toBeNull();
    expect(ports.bitmaps).toHaveLength(2);
    expect(ports.linkedReads).toEqual([]);
  });
});

describe('snapshot and handle sources keep main\'s results', () => {
  it('a snapshot returns its fitted composite and never reads a linked file', async () => {
    const data = new Uint8ClampedArray(40 * 50 * 4).fill(7);
    ports.fitted = { pixels: { width: 40, height: 50, data } };
    const raster = await decodeProjectPhotoForBrandMarks({ source: { kind: 'snapshot', tileDocumentId: 'tile' } });
    expect(raster).toMatchObject({ width: 40, height: 50 });
    expect(raster!.rgba.buffer).toBe(data.buffer);
    ports.fitted = { pixels: { width: 20, height: 50, data } };
    expect(await decodeProjectPhotoForBrandMarks({ source: { kind: 'snapshot', tileDocumentId: 'tile' } })).toBeNull();
    expect(ports.linkedReads).toEqual([]);
  });

  it('a granted handle decodes through one linked read; a prompt-state handle is not read', async () => {
    const file = pngFile(markedPhoto(600, 400));
    const granted = fakeHandle('granted', file);
    const raster = await decodeProjectPhotoForBrandMarks({ source: { kind: 'handle', handle: granted } });
    expect(raster).toMatchObject({ width: 600, height: 400 });
    const prompt = fakeHandle('prompt', file);
    expect(await decodeProjectPhotoForBrandMarks({ source: { kind: 'handle', handle: prompt } })).toBeNull();
    expect(prompt.getFile).not.toHaveBeenCalled();
    expect(ports.linkedReads).toEqual(['handle', 'handle']);
    expect(ports.bitmaps).toEqual([file]);
  });
});

describe('production prep path (prepareProjectPhoto)', () => {
  it('derives the folder brand summary from the single decoded source without re-decoding via createImageBitmap', async () => {
    const file = pngFile(markedPhoto(600, 400));
    const ref = { id: 'p', title: 'p', width: 600, height: 400, thumbnail: null, layerCount: 1, addedAt: 1,
      sourceByteHash: 'folder-hash', ...folderRef } as unknown as LibraryDocumentRef;
    const result = await prepareProjectPhoto({ ref, thumbnail: false, folderFile: file });
    expect(result.kind).toBe('ok');
    const preparation = result.kind === 'ok' ? result.preparation : null;
    expect(preparation?.brandSummary).toMatchObject({ width: 600, height: 400 });
    expect(ports.bitmaps).toEqual([]);
    expect(ports.linkedReads).toEqual([]);
  });
});
