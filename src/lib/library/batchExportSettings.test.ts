import { describe, expect, it } from 'vitest';

import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  isTransparentLookBackground,
  lookBatchExportSettings,
  planConfiguredBatchExportNames,
  readRememberedBatchExportSettings,
  resolveBatchExportLongEdgePx,
  serializeBatchExportListCsv,
  writeRememberedBatchExportSettings,
  type BatchExportSettings,
} from './batchExportSettings';
import { runProjectExport } from './batchExport';
import type { LibraryDocumentRef } from './types';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('batchExportSettings', () => {
  it('keeps original sequence numbers and collision suffixes when planning the remaining photos', () => {
    const subjects = ['first', 'next', 'last'].map(id => ({ id, title: 'Photo' }));
    for (const namingPattern of ['title', 'project-seq'] as const) {
      const settings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern };
      const names = planConfiguredBatchExportNames(subjects, 'Catalogue', settings);
      expect(planConfiguredBatchExportNames(subjects.slice(1), 'Catalogue', settings, { settings, names })).toEqual(names.slice(1));
    }
  });

  it('remembers an explicit background and adds a suffix after a filename sequence', () => {
    const storage = memoryStorage();
    const settings = writeRememberedBatchExportSettings({
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      format: 'png', namingPattern: 'title-seq', customPrefix: 'ignored', customSuffix: 'listing', background: 'black',
    }, storage);
    expect(readRememberedBatchExportSettings(storage)).toMatchObject({ background: 'black', customSuffix: 'listing' });
    expect(planConfiguredBatchExportNames([{ id: '1', title: 'SKU-61362GY-A.png' }], 'Shop', settings)[0]?.fileName)
      .toBe('SKU-61362GY-A_001_listing.png');
    expect(planConfiguredBatchExportNames([{ id: '1', title: 'Photo', product: { sku: '61362GY-A' } }], 'Shop', {
      ...settings, namingPattern: 'sku', customSuffix: 'web/v2.1',
    })[0]?.fileName).toBe('61362GY-A_web_v2.1.png');
  });

  it('persists and restores remembered format, size, quality, and naming choices', () => {
    const storage = memoryStorage();
    expect(readRememberedBatchExportSettings(storage)).toEqual(DEFAULT_BATCH_EXPORT_SETTINGS);

    const chosen: BatchExportSettings = {
      format: 'webp',
      longEdgePreset: '2048',
      customLongEdgePx: 1800,
      quality: 84,
      namingPattern: 'prefix-seq',
      customPrefix: 'spring-lookbook',
      sourceChoice: 'originals',
    };
    writeRememberedBatchExportSettings(chosen, storage);
    expect(storage.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY)).toBeTruthy();
    expect(readRememberedBatchExportSettings(storage)).toEqual({
      ...chosen,
    });
    expect(resolveBatchExportLongEdgePx(chosen)).toBe(2048);
  });

  it('falls back safely when persisted JSON is corrupt or out of bounds', () => {
    const storage = memoryStorage();
    storage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, '{bad-json');
    expect(readRememberedBatchExportSettings(storage)).toEqual(DEFAULT_BATCH_EXPORT_SETTINGS);

    storage.setItem(
      BATCH_EXPORT_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        format: 'unknown',
        longEdgePreset: 'custom',
        customLongEdgePx: 999999,
        quality: -5,
        namingPattern: 'title',
      }),
    );
    const normalized = readRememberedBatchExportSettings(storage);
    expect(normalized.format).toBe('jpeg');
    expect(resolveBatchExportLongEdgePx(normalized)).toBe(16_384);
    expect(normalized.quality).toBe(10);
  });

  it('plans unique filenames across naming patterns and honors planFileNames in runProjectExport', async () => {
    const subjects = [
      { id: '1', title: 'studio-sample-card.png' },
      { id: '2', title: 'Studio Sample Card.jpg' },
    ];
    expect(
      planConfiguredBatchExportNames(subjects, 'Spring Catalogue', {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        format: 'jpeg',
        namingPattern: 'project-seq',
      }).map((entry) => entry.fileName),
    ).toEqual(['Spring Catalogue_001.jpg', 'Spring Catalogue_002.jpg']);

    expect(
      planConfiguredBatchExportNames(subjects, 'Spring Catalogue', {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        format: 'png',
        namingPattern: 'prefix-title',
        customPrefix: 'shop',
      }).map((entry) => entry.fileName),
    ).toEqual([
      'shop_studio-sample-card.png',
      'shop_Studio Sample Card.png',
    ]);

    const downloaded: string[] = [];
    const docs: LibraryDocumentRef[] = subjects.map((subject, idx) => ({
      id: subject.id,
      title: subject.title,
      width: 100,
      height: 100,
      layerCount: 1,
      thumbnail: null,
      addedAt: idx,
      source: { kind: 'handle', handle: {} as FileSystemFileHandle },
    }));
    await runProjectExport(docs, {
      planFileNames: (items) =>
        planConfiguredBatchExportNames(items, 'Spring Catalogue', {
          ...DEFAULT_BATCH_EXPORT_SETTINGS,
          format: 'jpeg',
          namingPattern: 'title-seq',
        }),
      resolveFile: async (ref) => new File(['bytes'], ref.title, { type: 'image/jpeg' }),
      download: (_file, fileName) => downloaded.push(fileName),
    });
    expect(downloaded).toEqual([
      'studio-sample-card_001.jpg',
      'Studio Sample Card_002.jpg',
    ]);
  });

  it('preserves real shop SKU names (hyphens, underscores, dots) in Export Kept Photos naming and changes only filesystem-unsafe characters', () => {
    const shopSubjects = [
      { id: '1', title: '4C-horizontal-mailbox_front-loading.jpg' },
      { id: '2', title: '15-4b-horizontal-mailbox-5-door-high-unit-15-a-doors-14-usable-.jpg' },
      { id: '3', title: '01-61362GY-A_f1.jpg' },
      { id: '4', title: '54-High_School-Double_Std.jpg' },
      { id: '5', title: '2.5-inch-brass-number.jpg' },
      { id: '6', title: 'photo_1_.jpg' },
      { id: '7', title: 'custom/4C:mailbox*front?.jpg' },
    ];
    expect(
      planConfiguredBatchExportNames(shopSubjects, 'Mailboxes', lookBatchExportSettings(false))
        .map((entry) => entry.fileName),
    ).toEqual([
      '4C-horizontal-mailbox_front-loading.jpg',
      '15-4b-horizontal-mailbox-5-door-high-unit-15-a-doors-14-usable-.jpg',
      '01-61362GY-A_f1.jpg',
      '54-High_School-Double_Std.jpg',
      '2.5-inch-brass-number.jpg',
      'photo_1_.jpg',
      'custom_4C_mailbox_front.jpg',
    ]);
  });

  it('reserves every real SKU first, numbers duplicates with _2 / imagePosition without colliding with real SKUs, and suffixes Windows reserved names', () => {
    const subjects = [
      {
        id: 'detail-shot',
        title: '05-vertical-mailbox-detail',
        product: { sku: 'MB-3705D', imagePosition: 4 },
      },
      {
        id: 'hero-shot',
        title: '05-vertical-mailbox-main',
        product: { sku: 'MB-3705D', imagePosition: 1 },
      },
      {
        id: 'extra-shot',
        title: '05-vertical-mailbox-back',
        product: { sku: 'MB-3705D' },
      },
      {
        id: 'unmatched-room',
        title: '67-band-room-1',
      },
    ];

    const planned = planConfiguredBatchExportNames(subjects, 'Mailboxes', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      format: 'jpeg',
      namingPattern: 'sku',
    });

    expect(planned).toEqual([
      { id: 'detail-shot', title: '05-vertical-mailbox-detail', fileName: 'MB-3705D_4.jpg' },
      { id: 'hero-shot', title: '05-vertical-mailbox-main', fileName: 'MB-3705D.jpg' },
      { id: 'extra-shot', title: '05-vertical-mailbox-back', fileName: 'MB-3705D_2.jpg' },
      { id: 'unmatched-room', title: '67-band-room-1', fileName: '67-band-room-1.jpg' },
    ]);

    // Real SKUs X, X-2, and X_2 each keep their own primary name even when X has duplicates.
    const collisionSubjects = [
      { id: 'x-first', title: 'x-front', product: { sku: 'X', imagePosition: 1 } },
      { id: 'x-second', title: 'x-side', product: { sku: 'X', imagePosition: 2 } },
      { id: 'real-x-dash-2', title: 'x-dash-2', product: { sku: 'X-2' } },
      { id: 'real-x-under-2', title: 'x-under-2', product: { sku: 'X_2' } },
    ];
    expect(
      planConfiguredBatchExportNames(collisionSubjects, 'Lockers', {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        format: 'jpeg',
        namingPattern: 'sku',
      }).map((entry) => ({ id: entry.id, fileName: entry.fileName })),
    ).toEqual([
      { id: 'x-first', fileName: 'X.jpg' },
      { id: 'x-second', fileName: 'X_3.jpg' },
      { id: 'real-x-dash-2', fileName: 'X-2.jpg' },
      { id: 'real-x-under-2', fileName: 'X_2.jpg' },
    ]);

    // Windows reserved device names get an underscore suffix.
    const reservedSubjects = ['CON', 'nul', 'PRN', 'AUX', 'COM1', 'COM9', 'LPT1', 'LPT9'].map(
      (code, idx) => ({
        id: `win-${idx.toString()}`,
        title: `photo-${idx.toString()}`,
        product: { sku: code },
      }),
    );
    expect(
      planConfiguredBatchExportNames(reservedSubjects, 'Catalogue', {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        format: 'jpeg',
        namingPattern: 'sku',
      }).map((entry) => entry.fileName),
    ).toEqual([
      'CON_.jpg',
      'nul_.jpg',
      'PRN_.jpg',
      'AUX_.jpg',
      'COM1_.jpg',
      'COM9_.jpg',
      'LPT1_.jpg',
      'LPT9_.jpg',
    ]);

    const storage = memoryStorage();
    writeRememberedBatchExportSettings(
      {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        namingPattern: 'sku',
        includeExportListCsv: true,
      },
      storage,
    );
    expect(readRememberedBatchExportSettings(storage)).toMatchObject({
      namingPattern: 'sku',
      includeExportListCsv: true,
    });

    const csv = serializeBatchExportListCsv([
      { fileName: 'MB-3705D.jpg', sku: 'MB-3705D', width: 1000, height: 1000 },
      { fileName: 'evil.jpg', sku: '=CMD|\' /C calc\'!A0', width: 320, height: 320 },
    ]);
    expect(csv).toBe(
      [
        '"File Name","SKU","Width","Height","Pixel Size"',
        '"MB-3705D.jpg","MB-3705D","1000","1000","1000x1000"',
        '"evil.jpg","\'=CMD|\' /C calc\'!A0","320","320","320x320"',
      ].join('\r\n') + '\r\n',
    );
  });

  it('chooses JPEG on white or PNG for transparent look results at native size with original names', () => {
    expect(isTransparentLookBackground('#ffffff')).toBe(false);
    expect(isTransparentLookBackground('#ffffff00')).toBe(true);
    expect(isTransparentLookBackground('transparent')).toBe(true);

    expect(lookBatchExportSettings(false)).toEqual({
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      format: 'jpeg',
      longEdgePreset: 'full',
      quality: 90,
      namingPattern: 'title',
      sourceChoice: 'edited',
    });
    expect(lookBatchExportSettings(true)).toEqual({
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      format: 'png',
      longEdgePreset: 'full',
      quality: 90,
      namingPattern: 'title',
      sourceChoice: 'edited',
    });
  });
});
