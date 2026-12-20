import { afterEach, describe, expect, it, vi } from 'vitest';
import { unzipSync, zipSync } from 'fflate';

import { encodeRgba8Png } from '@/lib/export/pngWriter';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createLutAsset } from '@/model/LutAsset';
import { createSavedSelection, type SavedSelection } from '@/model/SavedSelection';
import { createSelectionFromMask } from '@/model/Selection';
import { createDocumentColorSettings } from '@/lib/image/colorProfile';

import { createGimpshopArchive, parseGimpshopProject } from './gimpshop';

/**
 * `pngWriter.ts` justifies its per-scanline adaptive-filtering pass with
 * "archives store these entries uncompressed", and `openRaster.ts` has always
 * honoured that by tagging its PNG entries `{ level: 0 }`. This file is the
 * gate that makes the same claim true of the `.gimpshop` writer: a finished PNG
 * is a zlib stream, so running the archive's DEFLATE over it again is a full
 * high-entropy scan on the main thread for no size gain.
 *
 * These assertions read the ZIP central directory rather than the inflated
 * bytes, because the defect is invisible after inflation — a double-deflated
 * archive round-trips perfectly, it just costs multiples of the time to write.
 */

const ZIP_METHOD_STORE = 0;
const ZIP_METHOD_DEFLATE = 8;
const END_OF_CENTRAL_DIRECTORY = 0x0605_4b50;
const CENTRAL_DIRECTORY_ENTRY = 0x0201_4b50;

/**
 * Maps every archive entry to its ZIP compression method, walking the central
 * directory the way any ZIP reader does. Deliberately hand-rolled: fflate's
 * `unzipSync` inflates and then discards the method, which is the one field
 * this test exists to inspect.
 */
function entryCompressionMethods(archive: Uint8Array): Map<string, number> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  let eocd = -1;

  for (let offset = archive.byteLength - 22; offset >= 0; offset -= 1) {
    if (view.getUint32(offset, true) === END_OF_CENTRAL_DIRECTORY) {
      eocd = offset;
      break;
    }
  }

  if (eocd < 0) {
    throw new Error('Archive has no end-of-central-directory record.');
  }

  const count = view.getUint16(eocd + 10, true);
  const methods = new Map<string, number>();
  let cursor = view.getUint32(eocd + 16, true);

  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== CENTRAL_DIRECTORY_ENTRY) {
      throw new Error(`Central directory entry ${index.toString()} has a bad signature.`);
    }

    const method = view.getUint16(cursor + 10, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const name = new TextDecoder().decode(archive.subarray(cursor + 46, cursor + 46 + nameLength));

    methods.set(name, method);
    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return methods;
}

/** Photo-shaped bytes: a flat fill deflates to nothing and would hide the defect. */
function noisyPixels(width: number, height: number, seedValue: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let seed = seedValue >>> 0 || 1;

  for (let index = 0; index < data.length; index += 4) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    seed >>>= 0;
    data[index] = seed & 0xff;
    data[index + 1] = (seed >>> 8) & 0xff;
    data[index + 2] = (seed >>> 16) & 0xff;
    data[index + 3] = 255;
  }

  return data;
}

function projectFile(archive: Uint8Array): File {
  return {
    arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
    size: archive.byteLength,
  } as File;
}

function parkedSelection(): SavedSelection {
  const mask = new Float32Array(8 * 8);
  mask[27] = 1;
  mask[28] = 0.5;

  return createSavedSelection({
    id: 'saved-1',
    name: 'Sky',
    selection: createSelectionFromMask(8, 8, mask, 1),
  })!;
}

/**
 * One archive carrying every entry kind the writer can emit: raster PNG, mask
 * PNG, selection PNG, composite PNG, an ICC profile, a 3D LUT payload, a parked
 * selection blob and the JSON manifest. Uses the production PNG encoder — the
 * `encodePixels` seam would let a fake return incompressible junk and make the
 * STORE/DEFLATE distinction meaningless.
 */
async function everyAssetKindArchive(): Promise<Uint8Array> {
  const profile = new Uint8Array(512);
  profile.set([0, 0, 2, 0, 97, 99, 115, 112]);
  const lut = await createLutAsset('lut-1', {
    title: 'Teal',
    size: 2,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    data: new Float32Array(24).fill(0.25),
  });
  const layer = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8, hasMask: true });
  const mask = new Float32Array(8 * 8).fill(1);
  const document = {
    ...createDocument({
      colorSettings: createDocumentColorSettings({
        byteLength: profile.length,
        colorSpace: 'RGB',
        fingerprint: 'abcd1234',
        name: 'Source profile',
        pcs: 'XYZ',
        source: 'embedded',
        version: '4.3.0',
      }),
      embeddedColorProfile: profile,
      height: 8,
      layers: [layer],
      lutAssets: { [lut.id]: lut },
      name: 'Compression project',
      width: 8,
    }),
    selection: createSelectionFromMask(8, 8, mask, 0),
  };

  return createGimpshopArchive({
    document,
    viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: () => ({ width: 8, height: 8, data: noisyPixels(8, 8, 0x9e37) }),
    readMaskPixels: () => ({ width: 8, height: 8, data: noisyPixels(8, 8, 0x1234) }),
    compositePixels: { width: 8, height: 8, data: noisyPixels(8, 8, 0x5bf0) },
    savedSelections: [parkedSelection()],
  });
}

describe('.gimpshop archive entry compression', () => {
  it('stores already-deflated PNG entries and keeps DEFLATE for entries that are not pre-compressed', async () => {
    const methods = entryCompressionMethods(await everyAssetKindArchive());
    const png = [...methods.keys()].filter((name) => name.endsWith('.png'));

    // Guards the fixture itself: a regression that stopped emitting an asset
    // kind would otherwise make the STORE assertion below vacuously true.
    expect(png.sort()).toEqual(['composite.png', 'layers/base.png', 'masks/base.png', 'selection.png']);

    for (const name of png) {
      expect({ name, method: methods.get(name) }).toEqual({ name, method: ZIP_METHOD_STORE });
    }

    for (const name of ['manifest.json', 'profiles/source.icc', 'luts/', 'selections/']) {
      const entry = [...methods.keys()].find((candidate) => candidate.startsWith(name));

      expect(entry).toBeDefined();
      expect({ name, method: methods.get(entry!) }).toEqual({ name, method: ZIP_METHOD_DEFLATE });
    }
  });

  it('round-trips a stored archive and a legacy fully-deflated one to identical pixels', async () => {
    const stored = await everyAssetKindArchive();

    // Exactly what the pre-fix writer emitted: same entries, same bytes, every
    // one of them run through the archive's level-6 DEFLATE.
    const legacy = zipSync(unzipSync(stored), { level: 6 });
    const legacyMethods = entryCompressionMethods(legacy);

    expect(legacyMethods.get('layers/base.png')).toBe(ZIP_METHOD_DEFLATE);

    const fromStored = await parseGimpshopProject(projectFile(stored));
    const fromLegacy = await parseGimpshopProject(projectFile(legacy));

    for (const asset of ['layers/base.png', 'masks/base.png', 'selection.png', 'composite.png']) {
      expect(fromStored.files[asset]).toBeDefined();
      // Both directions: today's reader opens a stored archive, and an archive
      // already on a user's disk from the deflating writer still opens.
      expect(fromLegacy.files[asset]).toEqual(fromStored.files[asset]);
      expect(unzipSync(stored)[asset]).toEqual(fromStored.files[asset]);
    }

    expect(fromLegacy.document.embeddedColorProfile).toEqual(fromStored.document.embeddedColorProfile);
    expect(fromLegacy.document.lutAssets['lut-1']?.digest).toBe(fromStored.document.lutAssets['lut-1']?.digest);
    expect(fromLegacy.savedSelections[0]?.data).toEqual(fromStored.savedSelections[0]?.data);
    expect(fromStored.compositeAsset).toBe('composite.png');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('encodes .gimpshop PNG entries in parallel via exportEncodePool exactPng workers with bit-identical straight-alpha output', async () => {
    const dispatched: Array<{ exactPng?: boolean; transfer?: Transferable[] }> = [];
    let activeCount = 0;
    let maxConcurrent = 0;
    class PoolFakeWorker {
      onmessage: ((event: { data: { id: number; blob: Blob } }) => void) | null = null;
      onerror: (() => void) | null = null;
      terminate = vi.fn();
      postMessage = vi.fn((request: { id: number; exactPng?: boolean; pixels: { width: number; height: number; data: Uint8Array } }, transfer?: Transferable[]) => {
        dispatched.push({ exactPng: request.exactPng, transfer });
        activeCount += 1;
        maxConcurrent = Math.max(maxConcurrent, activeCount);
        const bytes = encodeRgba8Png(request.pixels);
        setTimeout(() => {
          activeCount -= 1;
          this.onmessage?.({ data: { id: request.id, blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }) } });
        }, 0);
      });
    }
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 8 });
    vi.stubGlobal('Worker', PoolFakeWorker);
    vi.resetModules();

    const { exportEncodePool } = await import('@/lib/export/encoderWorker');
    try {
      const { createGimpshopArchive: createArchiveInWorker } = await import('./gimpshop');
      const bottom = createRasterLayer({ id: 'l1', name: 'Bottom', width: 2, height: 1 });
      const top = createRasterLayer({ id: 'l2', name: 'Top', width: 2, height: 1 });
      const doc = createDocument({ name: 'Worker save', width: 2, height: 1, layers: [bottom, top] });
      const lowAlphaPixels = { width: 2, height: 1, data: new Uint8Array([200, 100, 37, 1, 10, 20, 30, 255]) };
      const topPixels = { width: 2, height: 1, data: new Uint8Array([50, 60, 70, 2, 80, 90, 100, 255]) };

      const archive = await createArchiveInWorker({
        document: doc,
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: (layer) => (layer.id === 'l1' ? lowAlphaPixels : topPixels),
        readMaskPixels: () => null,
        compositePixels: lowAlphaPixels,
      });

      expect(dispatched).toHaveLength(3);
      expect(dispatched.every((call) => call.exactPng === true && (call.transfer?.length ?? 0) === 0)).toBe(true);
      expect(maxConcurrent).toBeGreaterThanOrEqual(2);
      expect(lowAlphaPixels.data.byteLength).toBe(8);

      const methods = entryCompressionMethods(archive);
      expect(methods.get('layers/l1.png')).toBe(ZIP_METHOD_STORE);
      expect(methods.get('layers/l2.png')).toBe(ZIP_METHOD_STORE);
      expect(methods.get('composite.png')).toBe(ZIP_METHOD_STORE);

      const extracted = unzipSync(archive);
      expect(extracted['layers/l1.png']).toEqual(encodeRgba8Png(lowAlphaPixels));
      expect(extracted['layers/l2.png']).toEqual(encodeRgba8Png(topPixels));
      expect(extracted['composite.png']).toEqual(encodeRgba8Png(lowAlphaPixels));

      // Ordinary save (no compositePixels, matching File -> Save Project) produces byte-for-byte
      // identical archive contents to the synchronous encodeRgba8Png baseline and writes no composite.png.
      const fixedNow = new Date('2026-12-01T12:00:00.000Z');
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(fixedNow);
      try {
        const ordinaryWorker = await createArchiveInWorker({
          document: doc,
          viewport: { zoom: 1, panX: 0, panY: 0 },
          readLayerPixels: (layer) => (layer.id === 'l1' ? lowAlphaPixels : topPixels),
          readMaskPixels: () => null,
        });
        const ordinarySync = await createArchiveInWorker({
          document: doc,
          viewport: { zoom: 1, panX: 0, panY: 0 },
          readLayerPixels: (layer) => (layer.id === 'l1' ? lowAlphaPixels : topPixels),
          readMaskPixels: () => null,
          encodePixels: async (pixels) => encodeRgba8Png(pixels),
        });
        expect(ordinaryWorker).toEqual(ordinarySync);
        expect(unzipSync(ordinaryWorker)['composite.png']).toBeUndefined();
      } finally {
        vi.useRealTimers();
      }
    } finally {
      exportEncodePool().dispose();
    }
  });
});
