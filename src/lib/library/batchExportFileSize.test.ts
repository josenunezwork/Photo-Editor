import { afterEach, describe, expect, it, vi } from 'vitest';

import * as encoding from '@/lib/export/exportFormats';
import { exportResizeDimensions } from '@/lib/export/exportOptions';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { exportConfiguredProjectPhotoDetailed } from '@/ui/projects/batch-export-review-lazy/convertBatchExportFile';

import {
  FILE_SIZE_MAX_ENCODES,
  FILE_SIZE_MIN_SHORT_EDGE_PX,
  fileSizeLongEdgeSteps,
  planBatchExportFileSize,
  type FileSizeAttempt,
} from './batchExportFileSize';
import { addBatchExportPreset, applyPresetToDraft, readBatchExportPresets, writeBatchExportPresets } from './batchExportPresets';
import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  normalizeBatchExportSettings,
  readRememberedBatchExportSettings,
  writeRememberedBatchExportSettings,
  type BatchExportSettings,
} from './batchExportSettings';

vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentComposite: vi.fn(),
}));

/** A fake encoder: bytes grow with quality and with output pixels. */
function fakeEncoder(width: number, height: number, bytesPerPixelAtQuality = (quality: number) => quality / 100) {
  const attempts: FileSizeAttempt[] = [];
  const long = Math.max(width, height);
  const encode = async (attempt: FileSizeAttempt) => {
    attempts.push(attempt);
    const scale = attempt.longEdge / long;
    const pixels = Math.round(width * scale) * Math.round(height * scale);
    const bytes = Math.round(pixels * bytesPerPixelAtQuality(attempt.quality));
    return { bytes, result: attempt };
  };
  return { attempts, encode };
}

describe('planBatchExportFileSize', () => {
  it('encodes once when the chosen quality already fits', async () => {
    const { attempts, encode } = fakeEncoder(2000, 1500);
    const found = await planBatchExportFileSize({ capBytes: 10_000_000, quality: 90, width: 2000, height: 1500, encode });
    expect(found).toMatchObject({ met: true, encodes: 1, attempt: { quality: 90, longEdge: 2000 } });
    expect(attempts).toEqual([{ quality: 90, longEdge: 2000 }]);
  });

  it.each([61, 64, 75, 83, 89])('finds the highest passing quality exactly (%i) at full size', async (target) => {
    const { attempts, encode } = fakeEncoder(2000, 1500);
    // bytes = 3,000,000 × q / 100, so the cap admits q ≤ target and refuses target + 1.
    const capBytes = 30_000 * target + 15_000;
    const found = await planBatchExportFileSize({ capBytes, quality: 90, width: 2000, height: 1500, encode });
    expect(found).toMatchObject({ met: true, attempt: { quality: target, longEdge: 2000 } });
    expect(found.encodes).toBeLessThanOrEqual(FILE_SIZE_MAX_ENCODES);
    expect(attempts.every(attempt => attempt.longEdge === 2000)).toBe(true);
  });

  it('steps the size down only after quality 60 misses, then searches quality again', async () => {
    const { attempts, encode } = fakeEncoder(2000, 1500);
    // Quality 60 at full size is 1.8 MB; at 1800 px it is about 1.46 MB.
    const found = await planBatchExportFileSize({ capBytes: 1_700_000, quality: 90, width: 2000, height: 1500, encode });
    expect(attempts.slice(0, 2)).toEqual([{ quality: 90, longEdge: 2000 }, { quality: 60, longEdge: 2000 }]);
    expect(attempts.slice(2).every(attempt => attempt.longEdge === 1800)).toBe(true);
    expect(found).toMatchObject({ met: true, attempt: { longEdge: 1800 } });
    expect(found.attempt.quality).toBeGreaterThan(60);
    // 1800 × 1350 × q / 100 ≤ 1.7 MB gives q ≤ 69.96, so 69 is the highest that fits.
    expect(found.attempt.quality).toBe(69);
    expect(found.encodes).toBe(attempts.length);
    expect(found.encodes).toBeLessThanOrEqual(FILE_SIZE_MAX_ENCODES);
  });

  it('stops at the 1000 px shorter-edge floor and reports the smallest file when the cap cannot be met', async () => {
    const { attempts, encode } = fakeEncoder(2000, 1500);
    const found = await planBatchExportFileSize({ capBytes: 1000, quality: 90, width: 2000, height: 1500, encode });
    expect(fileSizeLongEdgeSteps(2000, 1500)).toEqual([1800, 1620, 1458, 1334]);
    expect(attempts.map(attempt => attempt.longEdge)).toEqual([2000, 2000, 1800, 1620, 1458, 1334]);
    for (const { longEdge } of attempts) {
      const { height } = exportResizeDimensions(2000, 1500, { mode: 'long-edge', value: longEdge });
      expect(height).toBeGreaterThanOrEqual(FILE_SIZE_MIN_SHORT_EDGE_PX);
    }
    expect(found).toMatchObject({ met: false, attempt: { quality: 60, longEdge: 1334 }, encodes: 6 });
  });

  it('stops at 8 encodes on a large photo that never fits', async () => {
    const { attempts, encode } = fakeEncoder(8000, 6000);
    const found = await planBatchExportFileSize({ capBytes: 1, quality: 90, width: 8000, height: 6000, encode });
    expect(attempts).toHaveLength(FILE_SIZE_MAX_ENCODES);
    expect(found.met).toBe(false);
    expect(found.encodes).toBe(FILE_SIZE_MAX_ENCODES);
    expect(found.bytes).toBe(Math.min(...await Promise.all(attempts.map(async a => (await fakeEncoder(8000, 6000).encode(a)).bytes))));
  });

  it('never steps a photo whose shorter edge is already at or under 1000 px', async () => {
    const { attempts, encode } = fakeEncoder(1600, 900);
    const found = await planBatchExportFileSize({ capBytes: 1, quality: 90, width: 1600, height: 900, encode });
    expect(attempts).toEqual([{ quality: 90, longEdge: 1600 }, { quality: 60, longEdge: 1600 }]);
    expect(found).toMatchObject({ met: false, attempt: { quality: 60 } });
  });

  it('keeps a chosen quality under 60 and only steps size', async () => {
    const { attempts, encode } = fakeEncoder(2000, 1500);
    await planBatchExportFileSize({ capBytes: 1, quality: 40, width: 2000, height: 1500, encode });
    expect(attempts.every(attempt => attempt.quality === 40)).toBe(true);
  });
});

describe('maxFileKb in stored settings', () => {
  it('reads a settings record in main\'s shape unchanged', () => {
    const mainRecord = {
      format: 'webp', longEdgePreset: '2048', customLongEdgePx: 2048, quality: 80, namingPattern: 'sku',
      customPrefix: 'catalogue', sourceChoice: 'edited', includeExportListCsv: true,
    };
    const storage = new Map([[BATCH_EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify(mainRecord)]]);
    const read = readRememberedBatchExportSettings({ getItem: key => storage.get(key) ?? null });
    expect(read).toEqual(mainRecord);
    expect('maxFileKb' in read).toBe(false);
  });

  it.each([0, -5, 100_001, 12.5, '500', null, Number.NaN])('drops an invalid cap %s', (maxFileKb) => {
    expect('maxFileKb' in normalizeBatchExportSettings({ ...DEFAULT_BATCH_EXPORT_SETTINGS, maxFileKb })).toBe(false);
  });

  it('remembers a valid cap and carries it through a preset', () => {
    const storage = new Map<string, string>();
    const settings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, maxFileKb: 500 };
    writeRememberedBatchExportSettings(settings, { setItem: (key, value) => storage.set(key, value) });
    expect(readRememberedBatchExportSettings({ getItem: key => storage.get(key) ?? null }).maxFileKb).toBe(500);
    const presetStore = new Map<string, string>();
    const added = addBatchExportPreset([], 'Shop', settings);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(writeBatchExportPresets(added.presets, { getItem: key => presetStore.get(key) ?? null, setItem: (key, value) => presetStore.set(key, value) })).toBe(true);
    const [preset] = readBatchExportPresets({ getItem: key => presetStore.get(key) ?? null });
    expect(preset?.settings.maxFileKb).toBe(500);
    expect(applyPresetToDraft(DEFAULT_BATCH_EXPORT_SETTINGS, preset!).maxFileKb).toBe(500);
    expect('maxFileKb' in applyPresetToDraft(settings, { ...preset!, settings: DEFAULT_BATCH_EXPORT_SETTINGS })).toBe(false);
  });
});

describe('exportConfiguredProjectPhotoDetailed with a file-size cap', () => {
  afterEach(() => vi.restoreAllMocks());

  const snapshot: LibraryDocumentRef = {
    id: 'p', title: 'Photo', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 0,
    source: { kind: 'snapshot', tileDocumentId: 'saved-head' },
  };

  /** A counting fake encoder: the blob's size is f(quality, output pixels). */
  function spyEncoder() {
    return vi.spyOn(encoding, 'encodePixelsToBlob').mockImplementation(async (pixels, options) => {
      const size = options.resize ? exportResizeDimensions(pixels.width, pixels.height, options.resize) : pixels;
      const bytes = Math.round(size.width * size.height * (options.quality ?? 1));
      return new Blob([new Uint8Array(bytes)]);
    });
  }

  it('without a cap encodes each photo once with main\'s arguments and returns the encoder\'s bytes', async () => {
    const photos = [[3000, 2000], [1200, 1600], [640, 480]] as const;
    const encode = vi.spyOn(encoding, 'encodePixelsToBlob').mockImplementation(async (pixels) =>
      new Blob([Uint8Array.of(pixels.width % 251, pixels.height % 251, 7)]));
    const settings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: '2048', quality: 83 };
    for (const [width, height] of photos) {
      const pixels = { width, height, data: new Uint8Array(4) };
      vi.mocked(loadProjectDocumentComposite).mockResolvedValue(pixels);
      const result = await exportConfiguredProjectPhotoDetailed(snapshot, 'a.jpg', settings, async () => null);
      const resize = Math.max(width, height) > 2048 ? { resize: { mode: 'long-edge', value: 2048 } } : {};
      expect(encode.mock.lastCall).toEqual([pixels, { format: 'jpeg', ...resize, quality: 0.83 }, true, expect.any(AbortSignal)]);
      expect(Array.from(new Uint8Array(await result!.file.arrayBuffer()))).toEqual([width % 251, height % 251, 7]);
      expect(result).not.toHaveProperty('overFileSizeCap');
    }
    expect(encode).toHaveBeenCalledTimes(photos.length);
  });

  it('PNG ignores a stored cap and encodes once', async () => {
    const encode = spyEncoder();
    vi.mocked(loadProjectDocumentComposite).mockResolvedValue({ width: 3000, height: 2000, data: new Uint8Array(4) });
    const settings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', maxFileKb: 1 };
    await exportConfiguredProjectPhotoDetailed(snapshot, 'a.png', settings, async () => null);
    expect(encode).toHaveBeenCalledTimes(1);
  });

  it('reaches the planner: lowers quality, then size, and returns the fitting file with its size', async () => {
    const encode = spyEncoder();
    vi.mocked(loadProjectDocumentComposite).mockResolvedValue({ width: 2000, height: 1500, data: new Uint8Array(4) });
    const settings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, quality: 90, maxFileKb: 1700 };
    const result = await exportConfiguredProjectPhotoDetailed(snapshot, 'a.jpg', settings, async () => null);
    expect(encode.mock.calls.length).toBeGreaterThan(2);
    expect(encode.mock.calls.length).toBeLessThanOrEqual(FILE_SIZE_MAX_ENCODES);
    expect(encode.mock.calls[0]?.[1]).toEqual({ format: 'jpeg', quality: 0.9 });
    expect(encode.mock.calls[1]?.[1]).toEqual({ format: 'jpeg', quality: 0.6 });
    expect(result).toMatchObject({ width: 1800, height: 1350 });
    expect(result!.file.size).toBeLessThanOrEqual(1_700_000);
    expect(result).not.toHaveProperty('overFileSizeCap');
  });

  it('exports the smallest file tried and names the miss when the cap cannot be met', async () => {
    const encode = spyEncoder();
    vi.mocked(loadProjectDocumentComposite).mockResolvedValue({ width: 2000, height: 1500, data: new Uint8Array(4) });
    const settings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, quality: 90, maxFileKb: 1 };
    const result = await exportConfiguredProjectPhotoDetailed(snapshot, 'a.jpg', settings, async () => null);
    const smallest = Math.min(...await Promise.all(encode.mock.results.map(async r => (await r.value as Blob).size)));
    expect(result!.file.size).toBe(smallest);
    expect(result).toMatchObject({ width: 1334, height: 1001, overFileSizeCap: { bytes: smallest, capKb: 1 } });
  });
});
