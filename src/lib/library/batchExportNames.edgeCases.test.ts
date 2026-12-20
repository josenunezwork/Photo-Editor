import { describe, expect, it } from 'vitest';

import {
  folderNameKey,
  isValidFolderFileName,
  writeFolderFile,
  type FolderWriteOptions,
} from '@/lib/export/folderConflictWriter';
import {
  exportNameKey,
  type NamedExportSubject,
} from '@/lib/library/batchExportNames';
import {
  batchExportSkuStem,
  planConfiguredBatchExportNames,
} from '@/lib/library/batchExportNamePlanner';
import { DEFAULT_BATCH_EXPORT_SETTINGS } from '@/lib/library/batchExportSettings';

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

  it('de-collides NFC and NFD equivalent filenames in writeFolderFile under keep-both', async () => {
    const nfc = 'Caf\u00e9';
    const nfd = 'Cafe\u0301';
    expect(exportNameKey(nfc)).toBe(exportNameKey(nfd));

    const folder = strictMemoryFolder([[`${nfc}.jpg`, 'old']]);
    const written = await writeToStrictFolder(folder, `${nfd}.jpg`, 'keep-both');
    expect(written).toEqual({ status: 'written', name: `${nfd} (2).jpg` });
    expect(folder.entries.get(`${nfc}.jpg`)).toBe('old');
  });
});
