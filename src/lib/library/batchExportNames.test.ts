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
import { fitExportFileName } from '@/lib/export/fitExportFileName';
import type { BatchExportSettings } from './batchExportSettings';
import { lastWrittenNamesOf } from './exportRecord/exportChanged';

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
    policy, mayReplace: async () => true,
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
  // batchExportSkuStem used to strip only C0 and DEL, leaving C1 controls (\u0080-\u009f, e.g. \u0085 NEL) that
  // the folder writer refuses.
  it('strips C1 control characters from titles, SKUs and subfolder templates so folder export succeeds', async () => {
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

  // The SKU pattern joined stem and extension itself (120 UTF-16 units = up to 480 UTF-8 bytes) instead of going
  // through fitExportFileName, so its names could pass the folder writer's 255-byte limit.
  it('bounds planned filenames to 255 UTF-8 bytes for long ASCII, CJK, emoji and template names', async () => {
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
  it('keep-both trims a 255-byte planned filename before adding a collision suffix so folder write succeeds', async () => {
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

describe('batchExportNames.fitting', () => {
  /**
   * Names over the 255-byte limit are trimmed only before the part that makes them unique (the sequence number with
   * what follows it, or a ` (2)` mark), Export Changed recognises the trimmed names it wrote, and the planner always
   * finishes. Property-style: a seeded generator of long, multi-byte and colliding titles.
   */

  const LIMIT = 255;
  const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;
  const leaf = (name: string) => name.slice(name.lastIndexOf('/') + 1);
  const wellFormed = (text: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(text);

  function seeded(seed: number) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const GLYPHS = ['a', 'Z', '7', ' ', '-', 'é', '商', '📸', 'ß', '中'];
  function randomText(random: () => number, length: number): string {
    let text = '';
    for (let index = 0; index < length; index += 1) text += GLYPHS[Math.floor(random() * GLYPHS.length)]!;
    return `x${text}x`;
  }

  /** Titles from very short to far past the limit, with repeats so photos collide. */
  function randomSubjects(seed: number, count: number): NamedExportSubject[] {
    const random = seeded(seed);
    const pool = Array.from({ length: Math.max(2, Math.floor(count / 2)) }, () => {
      const roll = random();
      return randomText(random, roll < 0.3 ? 4 : roll < 0.6 ? 90 : 260);
    });
    return Array.from({ length: count }, (_, index) => ({
      id: `p${index}`,
      title: `${pool[Math.floor(random() * pool.length)]!}.png`,
      product: random() < 0.5 ? { sku: randomText(random, random() < 0.5 ? 3 : 110) } : undefined,
    }));
  }

  const SETTINGS: readonly [string, BatchExportSettings][] = [
    ['title-seq', { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'title-seq' }],
    ['title-seq with suffix', { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'title-seq', customSuffix: 'web' }],
    ['project-seq', { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'project-seq' }],
    ['prefix-seq', { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'prefix-seq', customPrefix: '商'.repeat(90) }],
    ['title', { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'title', customSuffix: '📸' }],
    ['prefix-title', { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'prefix-title', customPrefix: 'Shop' }],
    ['sku', { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku', customSuffix: 'v2' }],
    ['template, {seq} last', { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'template', nameTemplate: '{title}-{seq}' }],
    ['template, {seq} inside', { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'template', nameTemplate: '{title}-{seq}-{sku}' }],
    ['template, {seq} first', { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'template', nameTemplate: '{seq}_{title}' }],
  ];
  const LONG_PROJECT = `Summer ${'商'.repeat(100)}`;

  function expectSafeAndUnique(names: readonly string[]) {
    for (const name of names) {
      expect(utf8Bytes(leaf(name)), name).toBeLessThanOrEqual(LIMIT);
      expect(name, name).toMatch(/\.jpg$/u);
      expect(wellFormed(name), name).toBe(true);
    }
    expect(new Set(names.map(exportNameKey)).size).toBe(names.length);
  }

  const exportedRows = (names: readonly { id: string; fileName: string }[], receiptId: string, from = 1) =>
    names.map((entry, index) => ({
      type: 'exported', seq: from + index, at: from + index, refId: entry.id, receiptId, fileName: entry.fileName,
      fileDigest: '1'.repeat(64), fileByteLength: 100, contentKey: null,
    }));

  describe('fitExportFileName keeps the unique part', () => {
    it('returns a name that fits unchanged, however the stem is split', () => {
      const random = seeded(7);
      for (let run = 0; run < 300; run += 1) {
        const head = randomText(random, Math.floor(random() * 40));
        const keep = `_${String(run).padStart(3, '0')}`;
        expect(fitExportFileName(head, '', '.png', keep)).toBe(`${head}${keep}.png`);
        expect(fitExportFileName(head, ' (2)', '.png', keep)).toBe(fitExportFileName(`${head}${keep}`, ' (2)', '.png'));
      }
    });

    it('trims only the head of an overlong name, on character boundaries, and keeps the number, mark and extension', () => {
      const random = seeded(11);
      for (let run = 0; run < 300; run += 1) {
        const head = randomText(random, 100 + Math.floor(random() * 200));
        const keep = `_${String(run).padStart(4, '0')}_${randomText(random, Math.floor(random() * 6))}`;
        const tag = run % 2 === 0 ? '' : ` (${run.toString()})`;
        const fitted = fitExportFileName(head, tag, '.jpg', keep);
        expect(utf8Bytes(fitted)).toBeLessThanOrEqual(LIMIT);
        expect(wellFormed(fitted)).toBe(true);
        expect(fitted.endsWith(`${keep}${tag}.jpg`)).toBe(true);
        expect(head.startsWith(fitted.slice(0, fitted.length - `${keep}${tag}.jpg`.length))).toBe(true);
      }
    });

    it('trims the text after the number only once the text before it is gone', () => {
      const before = 'b'.repeat(200);
      const after = `_${'商'.repeat(30)}`; // 91 bytes
      const fitted = fitExportFileName(before, ' (2)', '.png', '_007', after);
      expect(utf8Bytes(fitted)).toBeLessThanOrEqual(LIMIT);
      expect(fitted.endsWith(`_007${after} (2).png`)).toBe(true);
      const longAfter = `_${'商'.repeat(100)}`;
      const cut = fitExportFileName(before, '', '.png', '_007', longAfter);
      expect(cut.startsWith('_007_商')).toBe(true);
      expect(cut.endsWith('.png')).toBe(true);
      expect(utf8Bytes(cut)).toBeLessThanOrEqual(LIMIT);
    });

    it('two numbers never fit to one name, even when the kept part alone passes the limit', () => {
      const tail = 'é'.repeat(200);
      const first = fitExportFileName('head', '', '.png', `_001${tail}`);
      const second = fitExportFileName('head', '', '.png', `_002${tail}`);
      expect(utf8Bytes(first)).toBeLessThanOrEqual(LIMIT);
      expect(exportNameKey(first)).not.toBe(exportNameKey(second));
    });
  });

  describe('planned export names over the byte limit', () => {
    it('a SKU cut at 120 characters never keeps half an emoji', () => {
      const stem = batchExportSkuStem(`${'a'.repeat(119)}📸tail`);
      expect(wellFormed(stem)).toBe(true);
      expect(stem).toBe('a'.repeat(119));
      expect(batchExportSkuStem(`${'a'.repeat(118)}📸tail`)).toBe(`${'a'.repeat(118)}📸`);
    });

    it('keep every photo its own sequence number when titles are long and shared', () => {
      const title = `${'商'.repeat(120)}.png`;
      const subjects = [0, 1, 2].map(index => ({ id: `p${index}`, title }));
      const names = planConfiguredBatchExportNames(subjects, 'Shop', { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'title-seq' })
        .map(entry => entry.fileName);
      expectSafeAndUnique(names);
      // Trimmed before the number: not `商…商 (2).jpg`, which loses the sequence.
      expect(names.map(name => /_(\d{3})\.[a-z]+$/u.exec(name)?.[1])).toEqual(['001', '002', '003']);
    });

    for (const [label, settings] of SETTINGS) {
      it(`${label}: are safe and unique, and Export Changed keeps every name it wrote`, () => {
        for (let seed = 1; seed <= 12; seed += 1) {
          const catalogue = randomSubjects(seed * 31, 10);
          const written = planConfiguredBatchExportNames(catalogue, LONG_PROJECT, settings, undefined, catalogue);
          expectSafeAndUnique(written.map(entry => entry.fileName));

          // Re-export some photos plus two new ones that share titles with written photos.
          const added = [
            { id: 'n1', title: catalogue[0]!.title, product: catalogue[0]!.product },
            { id: 'n2', title: catalogue[3]!.title },
          ];
          const all = [...catalogue, ...added];
          const changed = [catalogue[1]!, added[0]!, catalogue[0]!, added[1]!, catalogue[6]!];
          const replanned = planConfiguredBatchExportNames(changed, LONG_PROJECT, settings, undefined, all, undefined, {
            preserveCatalogueSequence: true,
            lastWrittenNames: lastWrittenNamesOf(exportedRows(written, 'r-1')),
          });
          const writtenById = new Map(written.map(entry => [entry.id, entry.fileName]));
          for (const entry of replanned) {
            const before = writtenById.get(entry.id);
            if (before !== undefined) expect(entry.fileName, `seed ${seed}`).toBe(before);
          }
          const others = new Set(written.map(entry => exportNameKey(entry.fileName)));
          for (const entry of replanned.filter(item => !writtenById.has(item.id))) {
            expect(others.has(exportNameKey(entry.fileName)), `${entry.fileName} seed ${seed}`).toBe(false);
          }
          expectSafeAndUnique(replanned.map(entry => entry.fileName));
        }
      });
    }

    // planWithLastWrittenNames joined stem and extension itself, so a new photo numbered after the recorded ones got its
    // whole long title: a name the folder refuses.
    it('Export Changed fits a new photo numbered after the written ones, keeping its number', () => {
      const settings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'title-seq' };
      const record = lastWrittenNamesOf(exportedRows([{ id: 'p1', fileName: 'Short_001.jpg' }, { id: 'p2', fileName: 'Short_002.jpg' }], 'r-1'));
      const longTitle = `${'商'.repeat(50)}${'📸'.repeat(40)}.png`;
      const replanned = planConfiguredBatchExportNames(
        [{ id: 'p1', title: 'Short.png' }, { id: 'p3', title: longTitle }, { id: 'p4', title: longTitle }],
        'Shop', settings, undefined, undefined, undefined, { lastWrittenNames: record },
      ).map(entry => entry.fileName);
      expectSafeAndUnique(replanned);
      expect(replanned[0]).toBe('Short_001.jpg');
      expect(replanned.slice(1).map(name => /_(\d{3})\.jpg$/u.exec(name)?.[1])).toEqual(['003', '004']);
    });

    it('Export Changed numbers a new photo past a trimmed name and finishes when the suffix alone passes the limit', () => {
      const settings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'title-seq', customSuffix: 'é'.repeat(140) };
      const catalogue = [{ id: 'p1', title: `${'a'.repeat(300)}.png` }, { id: 'p2', title: 'Short.png' }];
      const written = planConfiguredBatchExportNames(catalogue, 'Shop', settings, undefined, catalogue);
      const replanned = planConfiguredBatchExportNames(
        [...catalogue, { id: 'p3', title: catalogue[0]!.title }], 'Shop', settings, undefined, undefined, undefined,
        { lastWrittenNames: lastWrittenNamesOf(exportedRows(written, 'r-1')) },
      );
      expect(replanned.slice(0, 2).map(entry => entry.fileName)).toEqual(written.map(entry => entry.fileName));
      expectSafeAndUnique(replanned.map(entry => entry.fileName));
    });

    it('names that fit are exactly the pattern joined, as before', () => {
      const subjects = [{ id: 'a', title: 'Chair.png' }, { id: 'b', title: 'Chair.png' }, { id: 'c', title: 'Lamp 商.png' }];
      const plan = (settings: Partial<BatchExportSettings>) =>
        planConfiguredBatchExportNames(subjects, 'Summer', { ...DEFAULT_BATCH_EXPORT_SETTINGS, ...settings }).map(entry => entry.fileName);
      expect(plan({ namingPattern: 'title-seq', customSuffix: 'web', format: 'png' })).toEqual(['Chair_001_web.png', 'Chair_002_web.png', 'Lamp 商_003_web.png']);
      expect(plan({ namingPattern: 'title', format: 'png' })).toEqual(['Chair.png', 'Chair (2).png', 'Lamp 商.png']);
      expect(plan({ namingPattern: 'template', nameTemplate: '{seq}-{title}', format: 'png' })).toEqual(['001-Chair.png', '002-Chair.png', '003-Lamp 商.png']);
    });
  });
});
