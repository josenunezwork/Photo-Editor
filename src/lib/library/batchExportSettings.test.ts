import { describe, expect, it } from 'vitest';

import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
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
    ).toEqual(['Spring_Catalogue_001.jpg', 'Spring_Catalogue_002.jpg']);

    expect(
      planConfiguredBatchExportNames(subjects, 'Spring Catalogue', {
        ...DEFAULT_BATCH_EXPORT_SETTINGS,
        format: 'png',
        namingPattern: 'prefix-title',
        customPrefix: 'shop',
      }).map((entry) => entry.fileName),
    ).toEqual([
      'shop_studio_sample_card.png',
      'shop_Studio_Sample_Card (2).png',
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
      'studio_sample_card_001.jpg',
      'Studio_Sample_Card_002.jpg',
    ]);
  });

  it('names files by SKU with -2, -3 suffixes in CSV imagePosition order and serializes formula-safe export list CSVs', () => {
    const subjects = [
      {
        id: 'detail-shot',
        title: '05-vertical-mailbox-detail',
        product: { sku: 'MB-3705D', imagePosition: 2 },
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
      { id: 'detail-shot', title: '05-vertical-mailbox-detail', fileName: 'MB-3705D-2.jpg' },
      { id: 'hero-shot', title: '05-vertical-mailbox-main', fileName: 'MB-3705D.jpg' },
      { id: 'extra-shot', title: '05-vertical-mailbox-back', fileName: 'MB-3705D-3.jpg' },
      { id: 'unmatched-room', title: '67-band-room-1', fileName: '67_band_room_1.jpg' },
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
});
