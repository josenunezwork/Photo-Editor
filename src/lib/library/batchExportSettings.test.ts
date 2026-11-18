import { describe, expect, it } from 'vitest';

import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  isTransparentLookBackground,
  lookBatchExportSettings,
  planConfiguredBatchExportNames,
  readRememberedBatchExportSettings,
  resolveBatchExportLongEdgePx,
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
