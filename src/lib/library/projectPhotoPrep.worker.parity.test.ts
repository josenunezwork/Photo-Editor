// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { downscaleForBrandMarkLearning, summarizePhotoForBrandMarks, type BrandMarkRaster } from '@/lib/marketplace/brandMarks';
import { hashDistance } from './photoMeasurements';
import { photoMeasurementSourceKey } from './photoMeasurementCache';
import { measurePhotoMessage } from './photoMeasurementWorker';
import { brandMarkRasterFromRgba, decodeProjectPhotoForBrandMarks } from './projectPhotoBrandRaster';
import { achievableGridThumbnailEdge } from './projectThumbnailCache';
import type { LibraryDocumentRef } from './types';

const ports = vi.hoisted(() => ({
  decodes: [] as string[],
  snapshotExports: 0,
  sourceById: new Map<string, LocalMethodSource>(),
}));

vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async importActual => {
  const actual = await importActual<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>();
  return {
    ...actual,
    readProjectMethodPixels: async (input: { id: string }) => {
      ports.decodes.push(`pixels:${input.id}`);
      const found = ports.sourceById.get(input.id);
      if (!found) throw new Error('missing synthetic source');
      return found;
    },
    readProjectMethodSource: async (_project: unknown, id: string) => {
      ports.decodes.push(`source:${id}`);
      const found = ports.sourceById.get(id);
      if (!found) throw new Error('missing synthetic source');
      return found;
    },
  };
});

vi.mock('./projectDocuments', async importActual => {
  const actual = await importActual<typeof import('./projectDocuments')>();
  return {
    ...actual,
    projectDocumentToFile: async () => {
      ports.snapshotExports += 1;
      throw new Error('snapshot must not be re-encoded during idle prep');
    },
  };
});

import { measurePhotoFromRgba, prepareProjectPhoto, renderThumbnailFromRgba, resampleBoxRgba } from './projectPhotoPrep.worker';

/** Synthetic studio photograph with a smooth backdrop gradient, centred product and corner logo mark. */
function syntheticStudioRaster(width: number, height: number): BrandMarkRaster {
  const rgba = new Uint8Array(width * height * 4);
  const cx = width * 0.5;
  const cy = height * 0.52;
  const rx = width * 0.22;
  const ry = height * 0.28;
  for (let y = 0; y < height; y++) {
    const bg = 238 - Math.round((y / height) * 12);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const inMark = x >= Math.round(width * 0.03) && x < Math.round(width * 0.13)
        && y >= Math.round(height * 0.03) && y < Math.round(height * 0.09);
      const inSubject = Math.abs(x - cx) < rx && Math.abs(y - cy) < ry;
      if (inMark) {
        const stripe = ((x + y) % 8) < 4;
        rgba[i] = stripe ? 28 : 224;
        rgba[i + 1] = stripe ? 44 : 224;
        rgba[i + 2] = stripe ? 92 : 224;
        rgba[i + 3] = 255;
      } else if (inSubject) {
        rgba[i] = 72 + ((x * 5 + y * 3) % 28);
        rgba[i + 1] = 104 + ((x * 3 + y * 7) % 24);
        rgba[i + 2] = 142 + ((x * 7 + y * 5) % 24);
        rgba[i + 3] = 255;
      } else {
        rgba[i] = bg;
        rgba[i + 1] = bg;
        rgba[i + 2] = Math.min(255, bg + 2);
        rgba[i + 3] = 255;
      }
    }
  }
  return { width, height, rgba };
}

/** Lightweight box-downscaling OffscreenCanvas + createImageBitmap stub so reference paths run in jsdom. */
function installBoxCanvasStub() {
  const bitmapCalls: Array<{ blob: Blob; options: unknown }> = [];
  const encodedThumbs: Array<{ width: number; height: number; data: Uint8ClampedArray }> = [];

  vi.stubGlobal('ImageData', class FakeImageData {
    readonly data: Uint8ClampedArray;
    constructor(data: Uint8ClampedArray, readonly width: number, readonly height: number) {
      this.data = data;
    }
  });

  vi.stubGlobal('createImageBitmap', vi.fn(async (blob: Blob, options?: { resizeWidth?: number; resizeHeight?: number }) => {
    bitmapCalls.push({ blob, options });
    const decoded = await decodePngPixels(new Uint8Array(await blob.arrayBuffer()));
    const src: BrandMarkRaster = { width: decoded.width, height: decoded.height, rgba: decoded.data };
    const resized = options?.resizeWidth && options?.resizeHeight
      ? resampleBoxRgba(src, options.resizeWidth, options.resizeHeight)
      : src;
    return { width: resized.width, height: resized.height, raster: resized, close: () => undefined };
  }));

  vi.stubGlobal('OffscreenCanvas', class FakeOffscreenCanvas {
    width: number;
    height: number;
    private pixels: Uint8ClampedArray;
    constructor(width: number, height: number) {
      this.width = width;
      this.height = height;
      this.pixels = new Uint8ClampedArray(width * height * 4);
    }
    getContext() {
      const self = this;
      return {
        drawImage(bitmap: { raster: BrandMarkRaster }, _x: number, _y: number, dw = self.width, dh = self.height) {
          const out = resampleBoxRgba(bitmap.raster, dw, dh);
          self.pixels.set(out.rgba);
        },
        putImageData(imageData: { data: Uint8ClampedArray }) {
          self.pixels = new Uint8ClampedArray(imageData.data);
        },
        getImageData() {
          return { width: self.width, height: self.height, data: new Uint8ClampedArray(self.pixels) };
        },
      };
    }
    async convertToBlob(options?: { type?: string }) {
      encodedThumbs.push({ width: this.width, height: this.height, data: new Uint8ClampedArray(this.pixels) });
      const payload = new Uint8Array([0x52, 0x49, 0x46, 0x46, this.width & 0xff, this.height & 0xff]);
      const blob = new Blob([payload], { type: options?.type ?? 'image/webp' });
      // jsdom Blob lacks arrayBuffer(); attach it directly for data-URL encoding.
      Object.defineProperty(blob, 'arrayBuffer', { value: async () => payload.buffer });
      return blob;
    }
  });

  return { bitmapCalls, encodedThumbs };
}

// jsdom's Blob lacks arrayBuffer(); fastHeaderProbe and createImageBitmap stubs read Blob slices through it.
if (typeof Blob.prototype.arrayBuffer !== 'function') {
  Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

beforeEach(() => {
  ports.decodes = [];
  ports.snapshotExports = 0;
  ports.sourceById.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('single-decode in-memory prep parity', () => {
  it('downscaleForBrandMarkLearning(source, 768) is byte-identical to localMethodWorkingSource(source, 768)', () => {
    for (const [w, h] of [[1000, 1000], [1200, 800], [800, 1200], [997, 613], [400, 300]] as const) {
      const src = syntheticStudioRaster(w, h);
      const a = downscaleForBrandMarkLearning(src, 768);
      const b = localMethodWorkingSource(src, 768);
      expect(a.width).toBe(b.width);
      expect(a.height).toBe(b.height);
      let maxDiff = 0;
      for (let i = 0; i < a.rgba.length; i++) {
        const diff = Math.abs(a.rgba[i]! - b.data[i]!);
        if (diff > maxDiff) maxDiff = diff;
      }
      expect(maxDiff).toBe(0);
    }
  });

  it('measurePhotoFromRgba matches measurePhotoMessage (hash, exposure, colour cast, sharpness, subject)', async () => {
    installBoxCanvasStub();
    const full = syntheticStudioRaster(1200, 800);
    const pngBytes = encodeRgba8Png({ width: full.width, height: full.height, data: full.rgba } as never);
    const file = new File([pngBytes as BlobPart], 'studio.png', { type: 'image/png' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => pngBytes.buffer.slice(pngBytes.byteOffset, pngBytes.byteOffset + pngBytes.byteLength) });

    const reference = await measurePhotoMessage({ kind: 'photo-measurement', file, width: full.width, height: full.height, subject: false });
    expect('evidence' in reference).toBe(true);
    const refEvidence = 'evidence' in reference ? reference.evidence : null;
    expect(refEvidence).not.toBeNull();

    const actual = measurePhotoFromRgba(full);
    expect(actual).not.toBeNull();
    expect(actual!.width).toBe(refEvidence!.width);
    expect(actual!.height).toBe(refEvidence!.height);
    expect(hashDistance(actual!.hash, refEvidence!.hash)).toBe(0);
    expect(actual!.sharpnessRegion).toBe(refEvidence!.sharpnessRegion);
    expect(Math.abs(actual!.exposure.mean - refEvidence!.exposure.mean)).toBeLessThan(0.005);
    expect(Math.abs(actual!.exposure.median - refEvidence!.exposure.median)).toBeLessThan(0.01);
    expect(Math.abs(actual!.colourCast.strength - refEvidence!.colourCast.strength)).toBeLessThan(0.005);
    expect(actual!.subject?.method).toBe(refEvidence!.subject?.method);
    if (refEvidence!.subject && actual!.subject) {
      expect(Math.abs(actual!.subject.area - refEvidence!.subject.area)).toBeLessThan(0.01);
      expect(Math.abs(actual!.subject.x - refEvidence!.subject.x)).toBeLessThan(0.01);
      expect(Math.abs(actual!.subject.y - refEvidence!.subject.y)).toBeLessThan(0.01);
    }
  });

  it('brandMarkRasterFromRgba + summarizePhotoForBrandMarks matches decodeProjectPhotoForBrandMarks and enforces size guards', async () => {
    const { bitmapCalls } = installBoxCanvasStub();
    const full = syntheticStudioRaster(1200, 800);
    const pngBytes = encodeRgba8Png({ width: full.width, height: full.height, data: full.rgba } as never);
    const file = new File([pngBytes as BlobPart], 'studio.png', { type: 'image/png' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => pngBytes.buffer.slice(pngBytes.byteOffset, pngBytes.byteOffset + pngBytes.byteLength) });

    const viaFile = await decodeProjectPhotoForBrandMarks({ source: { kind: 'folder', grantId: 'g', path: 'a.png' } }, file);
    expect(viaFile).not.toBeNull();
    // Large >768 px file passes resizeWidth/resizeHeight to createImageBitmap instead of full-res decode.
    expect(bitmapCalls).toHaveLength(1);
    expect(bitmapCalls[0]!.options).toEqual({ resizeWidth: 768, resizeHeight: 512, resizeQuality: 'high' });

    const inMemory = brandMarkRasterFromRgba(full);
    expect(inMemory).not.toBeNull();
    expect(inMemory!.width).toBe(viaFile!.width);
    expect(inMemory!.height).toBe(viaFile!.height);

    const sumA = summarizePhotoForBrandMarks(inMemory!);
    const sumB = summarizePhotoForBrandMarks(viaFile!);
    expect(sumA.width).toBe(sumB.width);
    expect(sumA.height).toBe(sumB.height);
    expect(sumA.fingerprint).toEqual(sumB.fingerprint);

    expect(brandMarkRasterFromRgba({ width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4) })).toBeNull();
    expect(brandMarkRasterFromRgba({ width: 9000, height: 9000, rgba: new Uint8Array(0) })).toBeNull();
  });

  it('renderThumbnailFromRgba derives a 320 px thumbnail from the 768 px intermediate within 1-2 LSB of full-res downscale', async () => {
    const { encodedThumbs } = installBoxCanvasStub();
    const full = syntheticStudioRaster(1200, 800);
    const working768 = downscaleForBrandMarkLearning(full, 768);
    const result = await renderThumbnailFromRgba(working768, full.width, full.height, 320);
    expect(result).not.toBeNull();
    expect(result!.renderedEdge).toBe(achievableGridThumbnailEdge({ width: 1200, height: 800 }, 320));
    expect(result!.displayUrl).toMatch(/^data:image\/webp;base64,/);
    expect(encodedThumbs).toHaveLength(1);
    expect(encodedThumbs[0]!.width).toBe(320);
    expect(encodedThumbs[0]!.height).toBe(214);

    // Compare smooth backdrop pixels from 768->320 two-stage downscale against direct 1200->320 box downscale.
    const direct = resampleBoxRgba(full, 320, 214);
    let maxSmoothDiff = 0;
    for (let y = 10; y < 40; y++) {
      for (let x = 200; x < 300; x++) {
        const p = (y * 320 + x) * 4;
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(encodedThumbs[0]!.data[p + c]! - direct.rgba[p + c]!);
          if (d > maxSmoothDiff) maxSmoothDiff = d;
        }
      }
    }
    expect(maxSmoothDiff).toBeLessThanOrEqual(2);
  });

  it('handles tiny and extreme aspect ratios safely without throwing', () => {
    const tiny = measurePhotoFromRgba({ width: 2, height: 2, rgba: new Uint8Array(16).fill(180) });
    expect(tiny).not.toBeNull();
    expect(tiny!.width).toBe(3);
    expect(tiny!.height).toBe(3);
    const strip = measurePhotoFromRgba({ width: 1000, height: 2, rgba: new Uint8Array(1000 * 2 * 4).fill(128) });
    expect(strip).not.toBeNull();
    expect(strip!.height).toBe(3);
  });

  it('prepareProjectPhoto decodes once for handle, folder and snapshot, never re-encodes snapshots, and guards measurementFileKey', async () => {
    const { bitmapCalls } = installBoxCanvasStub();
    const full = syntheticStudioRaster(900, 600);
    const pngBytes = encodeRgba8Png({ width: full.width, height: full.height, data: full.rgba } as never);
    const digest = await sha256Bytes(pngBytes);
    const file = new File([pngBytes as BlobPart], 'photo.png', { type: 'image/png', lastModified: 42 });

    const makeSource = async (id: string, decoder: string, revision: string): Promise<LocalMethodSource> => ({
      width: full.width,
      height: full.height,
      rgba: full.rgba,
      identity: id,
      revision,
      decoder,
      orientation: 1,
      profile: 'srgb',
      originalByteDigest: decoder === 'library-snapshot-composite-v1' ? await sha256Bytes(full.rgba) : digest,
      originalByteLength: pngBytes.byteLength,
    });

    // 1. Handle photo: decodes once via readProjectMethodSource, zero createImageBitmap calls, keeps measurementFileKey + thumbnail.
    ports.sourceById.set('h1', await makeSource('h1', 'browser-srgb-file-v1', `file:42:${file.size}`));
    const handleRef = {
      id: 'h1', title: 'h1', width: 900, height: 600, thumbnail: null, layerCount: 1, addedAt: 1, sourceByteHash: digest,
      source: { kind: 'handle', handle: { queryPermission: async () => 'granted', getFile: async () => file } },
    } as unknown as LibraryDocumentRef;
    const handleRes = await prepareProjectPhoto({ ref: handleRef, thumbnail: true });
    expect(handleRes.kind).toBe('ok');
    if (handleRes.kind === 'ok') {
      expect(handleRes.preparation.measurements).toMatchObject({ version: 1, width: 768, height: 512 });
      expect(handleRes.preparation.measurementFileKey).toBe(JSON.stringify([file.size, 42, 'image/png']));
      expect(handleRes.preparation.brandSummary).toMatchObject({ width: 768, height: 512 });
      expect(handleRes.thumbnail?.renderedEdge).toBe(320);
      expect(handleRes.thumbnail?.displayUrl).toMatch(/^data:image\/webp;base64,/);
    }

    // 2. Folder photo: decodes once via readProjectMethodPixels, zero createImageBitmap calls, MUST omit measurementFileKey.
    ports.sourceById.set('f1', await makeSource('f1', 'browser-srgb-file-v1', `file:42:${file.size}`));
    const folderRef = {
      id: 'f1', title: 'f1', width: 900, height: 600, thumbnail: null, layerCount: 1, addedAt: 1, sourceByteHash: digest,
      source: { kind: 'folder', grantId: 'a'.repeat(32), path: 'shoots/f1.png' },
    } as unknown as LibraryDocumentRef;
    const folderRes = await prepareProjectPhoto({ ref: folderRef, thumbnail: true, folderFile: file });
    expect(folderRes.kind).toBe('ok');
    if (folderRes.kind === 'ok') {
      expect(folderRes.preparation.measurements).toMatchObject({ version: 1, width: 768, height: 512 });
      expect(folderRes.preparation.measurementFileKey).toBeUndefined();
      expect(folderRes.preparation.brandSummary).toMatchObject({ width: 768, height: 512 });
      expect(folderRes.thumbnail).toBeNull();
    }

    // 3. Snapshot photo: decodes once, NEVER calls projectDocumentToFile (zero PNG re-encode), populates measurements.
    ports.sourceById.set('s1', await makeSource('s1', 'library-snapshot-composite-v1', 'snapshot:tile-s1:0'));
    const snapRef = {
      id: 's1', title: 's1', width: 900, height: 600, thumbnail: null, layerCount: 1, addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: 'tile-s1' },
    } as unknown as LibraryDocumentRef;
    const snapRes = await prepareProjectPhoto({ ref: snapRef, thumbnail: false });
    expect(snapRes.kind).toBe('ok');
    if (snapRes.kind === 'ok') {
      expect(snapRes.preparation.measurements).toMatchObject({ version: 1, width: 768, height: 512 });
      expect(snapRes.preparation.measurementFileKey).toBeUndefined();
      expect(snapRes.preparation.brandSummary).toMatchObject({ width: 768, height: 512 });
    }

    // 4. Snapshot photo with already-reusable measurements omits measurements (preserves existing contract).
    const sourceKey = photoMeasurementSourceKey(snapRef);
    const snapCachedRef: LibraryDocumentRef = {
      ...snapRef,
      photoMeasurements: { sourceKey, fileKey: sourceKey, evidence: snapRes.kind === 'ok' ? snapRes.preparation.measurements! : undefined! },
    };
    const snapCachedRes = await prepareProjectPhoto({ ref: snapCachedRef, thumbnail: false });
    expect(snapCachedRes.kind).toBe('ok');
    if (snapCachedRes.kind === 'ok') {
      expect(snapCachedRes.preparation.measurements).toBeUndefined();
    }

    // Every photo decoded once; zero redundant createImageBitmap decodes; zero snapshot re-encodes.
    expect(ports.decodes).toEqual(['source:h1', 'pixels:f1', 'source:s1', 'source:s1']);
    expect(bitmapCalls).toHaveLength(0);
    expect(ports.snapshotExports).toBe(0);
  });
});
