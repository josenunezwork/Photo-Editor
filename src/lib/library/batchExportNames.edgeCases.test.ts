import { describe, expect, it } from 'vitest';

import {
  folderNameKey,
  isValidFolderFileName,
  writeFolderFile,
  type FolderWriteOptions,
} from '@/lib/export/folderConflictWriter';
import {
  batchExportBaseName,
  exportNameKey,
  type NamedExportSubject,
} from '@/lib/library/batchExportNames';
import {
  batchExportFolderTemplateGap,
  batchExportSkuStem,
  planConfiguredBatchExportNames,
} from '@/lib/library/batchExportNamePlanner';
import {
  DEFAULT_BATCH_EXPORT_SETTINGS,
  serializeBatchExportListCsv,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import { lastWrittenNamesOf } from '@/lib/library/exportRecord/exportChanged';

const MAX_SEGMENT_BYTES = 255;
const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

/** Minimal POSIX-like folder enforcing the 255-UTF-8-byte segment limit real File System Access enforces. */
function strictMemoryFolder(initial: readonly (readonly [string, string])[] = []) {
  const entries = new Map<string, string>(initial);
  const directory = {
    async removeEntry(name: string) {
      if (!entries.delete(name)) throw new DOMException('Missing', 'NotFoundError');
    },
    async *keys() {
      yield* entries.keys();
    },
    async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
      if (utf8Bytes(name) > MAX_SEGMENT_BYTES) {
        throw new TypeError(`Name exceeds ${MAX_SEGMENT_BYTES} UTF-8 bytes (${utf8Bytes(name)}).`);
      }
      if (!entries.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
      if (!entries.has(name)) entries.set(name, '');
      return {
        getFile: async () => new File([entries.get(name) ?? ''], name, { lastModified: 1 }),
        createWritable: async () => {
          let pending = '';
          return {
            write: async (file: Blob) => { pending = await file.text(); },
            close: async () => { entries.set(name, pending); },
            abort: async () => {},
          };
        },
      };
    },
  } as unknown as FileSystemDirectoryHandle;
  return { entries, directory };
}

async function writeToStrictFolder(
  folder: ReturnType<typeof strictMemoryFolder>,
  fileName: string,
  policy: FolderWriteOptions['policy'] = 'keep-both',
  plannedNames: readonly string[] = [fileName],
) {
  const names = new Set<string>();
  for await (const existing of folder.directory.keys()) names.add(folderNameKey(existing));
  return writeFolderFile(folder.directory, new File(['img'], fileName), fileName, {
    policy,
    current: () => true,
    names,
    plannedNames: new Set(plannedNames.map(folderNameKey)),
  });
}

const subject = (id: string, title: string, sku?: string): NamedExportSubject => ({
  id,
  title,
  ...(sku ? { product: { sku } } : {}),
});

describe('batch export naming edge cases and folder-writer contract', () => {
  // Product defect: batchExportNames.ts:15-16 (UNSAFE_FILENAME_CHARS / EDGE_UNSAFE_OR_DOT_SPACE)
  // and batchExportNamePlanner.ts:45 (batchExportSkuStem) strip only C0 (\u0000-\u001f) and DEL (\u007f),
  // leaving C1 controls (\u0080-\u009f, e.g. \u0085 NEL) intact while folderConflictWriter.ts:44 rejects them.
  it.fails('strips C1 control characters from titles, SKUs and subfolder templates so folder export succeeds', async () => {
    const subjects = [
      subject('p1', 'Mug\u0085Blue.png', 'SKU\u0090-1'),
      subject('p2', 'Cup\u0080Red.png'),
    ];
    const titlePlan = planConfiguredBatchExportNames(subjects, 'Shop', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      namingPattern: 'title',
    });
    const skuPlan = planConfiguredBatchExportNames(subjects, 'Shop', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      namingPattern: 'sku',
    });
    const folder = strictMemoryFolder();
    for (const entry of [...titlePlan, ...skuPlan]) {
      expect(isValidFolderFileName(entry.fileName)).toBe(true);
      await expect(writeToStrictFolder(folder, entry.fileName)).resolves.toMatchObject({ status: 'written' });
    }
    expect(batchExportSkuStem('SKU\u0085-1')).not.toMatch(/[\u0080-\u009f]/u);
  });

  // Product defect: batchExportNames.ts:27 (batchExportBaseName), batchExportNamePlanner.ts:45 (batchExportSkuStem
  // slices 120 UTF-16 units = up to 480 UTF-8 bytes) and planConfiguredBatchExportNames never cap filenames
  // to the 255-UTF-8-byte limit enforced by folderConflictWriter.ts:41,54.
  it.fails('bounds planned filenames to 255 UTF-8 bytes for long ASCII, CJK, emoji and template names', async () => {
    const longAscii = `${'a'.repeat(280)}.jpg`;
    const longCjk = `${'商'.repeat(95)}.png`; // 285 UTF-8 bytes
    const longEmoji = `${'📸'.repeat(70)}.png`; // 280 UTF-8 bytes
    const subjects = [
      subject('p1', longAscii, '商'.repeat(100)),
      subject('p2', longCjk),
      subject('p3', longEmoji),
    ];
    const titlePlan = planConfiguredBatchExportNames(subjects, 'Shop', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      namingPattern: 'title',
    });
    const skuPlan = planConfiguredBatchExportNames(subjects.slice(0, 1), 'Shop', {
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      namingPattern: 'sku',
    });
    const templatePlan = planConfiguredBatchExportNames(subjects.slice(0, 1), 'P'.repeat(120), {
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      namingPattern: 'template',
      nameTemplate: '{project}-{title}-{sku}',
    });
    const folder = strictMemoryFolder();
    for (const entry of [...titlePlan, ...skuPlan, ...templatePlan]) {
      expect(utf8Bytes(entry.fileName)).toBeLessThanOrEqual(MAX_SEGMENT_BYTES);
      expect(isValidFolderFileName(entry.fileName)).toBe(true);
      await expect(writeToStrictFolder(folder, entry.fileName)).resolves.toMatchObject({ status: 'written' });
    }
  });

  // Product defect: folderConflictWriter.ts:147-164 (writeKeepBoth) appends " (2)" to an already-255-byte
  // valid plannedName without checking MAX_NAME_BYTES or trimming the stem, passing a 259-byte name to getFileHandle.
  it.fails('keep-both trims a 255-byte planned filename before adding a collision suffix so folder write succeeds', async () => {
    const atLimit = `${'x'.repeat(251)}.jpg`; // exactly 255 UTF-8 bytes
    expect(isValidFolderFileName(atLimit)).toBe(true);
    const folder = strictMemoryFolder([[atLimit, 'existing-bytes']]);

    const result = await writeToStrictFolder(folder, atLimit, 'keep-both');
    expect(result.status).toBe('written');
    if (result.status === 'written') {
      expect(result.name).not.toBe(atLimit);
      expect(utf8Bytes(result.name)).toBeLessThanOrEqual(MAX_SEGMENT_BYTES);
      expect(folder.entries.get(atLimit)).toBe('existing-bytes');
      expect(folder.entries.get(result.name)).toBe('img');
    }
  });

  it('handles empty, single, and Windows-reserved names across flat and subfoldered plans', () => {
    expect(planConfiguredBatchExportNames([], 'Shop', DEFAULT_BATCH_EXPORT_SETTINGS)).toEqual([]);

    const one = planConfiguredBatchExportNames([subject('p1', 'CON.v2.png')], 'Shop', DEFAULT_BATCH_EXPORT_SETTINGS);
    expect(one).toEqual([{ id: 'p1', title: 'CON.v2.png', fileName: '_CON.v2.jpg' }]);

    const folderedSettings: BatchExportSettings = {
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      folderTemplate: '{sku}',
      namingPattern: 'title',
    };
    const subjects = [
      subject('p1', 'mug.png', 'CON'),
      subject('p2', 'MUG.png', 'con'),
      subject('p3', 'nul.jpg', 'NUL.txt'),
    ];
    expect(batchExportFolderTemplateGap(subjects, 'Shop', folderedSettings)).toBeNull();
    const planned = planConfiguredBatchExportNames(subjects, 'Shop', folderedSettings);
    // Case-equivalent folders merge under the first spelling and de-collide inside that folder.
    expect(planned.map(entry => entry.fileName)).toEqual([
      'CON_/mug.jpg',
      'CON_/MUG (2).jpg',
      'NUL_.txt/_nul.jpg',
    ]);
  });

  it('groups NFC and NFD equivalent folder names and titles without colliding on disk', async () => {
    const nfc = 'Caf\u00e9';
    const nfd = 'Cafe\u0301';
    expect(exportNameKey(nfc)).toBe(exportNameKey(nfd));

    const planned = planConfiguredBatchExportNames(
      [subject('p1', `${nfc}.png`), subject('p2', `${nfd}.jpg`)],
      'Shop',
      DEFAULT_BATCH_EXPORT_SETTINGS,
    );
    expect(planned.map(entry => entry.fileName)).toEqual([`${nfc}.jpg`, `${nfd} (2).jpg`]);

    const folder = strictMemoryFolder([[`${nfc}.jpg`, 'old']]);
    const written = await writeToStrictFolder(folder, `${nfd}.jpg`, 'keep-both');
    expect(written).toEqual({ status: 'written', name: `${nfd} (2).jpg` });
    expect(folder.entries.get(`${nfc}.jpg`)).toBe('old');
  });

  it('keeps Export Changed filenames stable across a second run and advances sequence past recorded names', () => {
    const settings: BatchExportSettings = {
      ...DEFAULT_BATCH_EXPORT_SETTINGS,
      namingPattern: 'project-seq',
    };
    const recorded = lastWrittenNamesOf([
      { type: 'exported', seq: 1, refId: 'p1', receiptId: 'r1', fileName: 'Shop_001.jpg', contentKey: null },
      { type: 'exported', seq: 2, refId: 'p2', receiptId: 'r1', fileName: 'Shop_002.jpg', contentKey: null },
      { type: 'exported', seq: 3, refId: 'p3', receiptId: 'r1', fileName: 'Shop_003.jpg', contentKey: null },
    ]);
    const all = [subject('p1', 'A.png'), subject('p2', 'B.png'), subject('p3', 'C.png'), subject('p4', 'D.png')];
    const changed = [all[1]!, all[3]!];
    const secondRun = planConfiguredBatchExportNames(changed, 'Shop', settings, undefined, all, undefined, {
      preserveCatalogueSequence: true,
      lastWrittenNames: recorded,
    });
    expect(secondRun.map(entry => entry.fileName)).toEqual(['Shop_002.jpg', 'Shop_004.jpg']);
  });

  it('neutralizes spreadsheet formula prefixes in export-list.csv even with leading spaces or quotes', () => {
    const csv = serializeBatchExportListCsv(
      [{ fileName: ' =SUM(A1).jpg', sku: '-123', width: 100, height: 200, altText: '@cmd "quoted"' }],
      { altText: true },
    );
    expect(csv).toContain('"\' =SUM(A1).jpg"');
    expect(csv).toContain('"\'-123"');
    expect(csv).toContain('"\'@cmd ""quoted"""');
    expect(batchExportBaseName('...   ...')).toBe('document');
  });
});
