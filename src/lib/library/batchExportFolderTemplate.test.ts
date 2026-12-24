import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { runControlledProjectExport } from '@/lib/library/batchExport';
import type { NamedExportSubject } from '@/lib/library/batchExportNames';
import { batchExportFolderTemplateGap, planConfiguredBatchExportNames } from '@/lib/library/batchExportNamePlanner';
import { parseFolderTemplate } from '@/lib/library/batchExportNameTemplate';
import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  normalizeBatchExportSettings,
  readRememberedBatchExportSettings,
  writeRememberedBatchExportSettings,
  type BatchExportNamingPattern,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { createFolderDelivery, runConfiguredBatchExport } from '@/ui/projects/batch-export-review-lazy/batchExportDelivery';
import * as conversion from '@/ui/projects/batch-export-review-lazy/convertBatchExportFile';

const settingsWith = (folderTemplate: string, extra: Partial<BatchExportSettings> = {}): BatchExportSettings =>
  ({ ...DEFAULT_BATCH_EXPORT_SETTINGS, folderTemplate, ...extra });

const photo = (id: string, title: string, sku?: string): NamedExportSubject =>
  ({ id, title, ...(sku === undefined ? {} : { product: { sku } as NonNullable<NamedExportSubject['product']> }) });

describe('subfolder template: one photo per row', () => {
  const front = photo('p1', 'front.jpg', 'SKU1');
  const slashed = photo('p2', 'front.jpg', 'A/B');
  const values = { look: 'Clean White' };
  const rows: readonly {
    readonly template: string;
    readonly subject?: NamedExportSubject;
    readonly path?: string;
    readonly refused?: string;
  }[] = [
    { template: '{sku}', path: 'SKU1/front.jpg' },
    { template: '{project}', path: 'Shop Spring/front.jpg' },
    { template: '{look}', path: 'Clean White/front.jpg' },
    { template: '{title}', path: 'front/front.jpg' },
    { template: 'Mixed {sku} {look}', path: 'Mixed SKU1 Clean White/front.jpg' },
    { template: '{colour}', refused: 'unknown-token' },
    { template: '{seq}', refused: 'folder-token' },
    { template: '{position:2}', refused: 'folder-token' },
    { template: '...', refused: 'empty-folder' },
    { template: 'con', path: 'con_/front.jpg' },
    { template: '{sku}', subject: slashed, path: 'A-B/front.jpg' },
    { template: '{sku}/{look}', refused: 'nested' },
  ];

  it.each(rows)('$template', ({ template, subject = front, path, refused }) => {
    const parsed = parseFolderTemplate(template);
    const settings = settingsWith(template);
    const gap = parsed.ok ? batchExportFolderTemplateGap([subject], 'Shop Spring', settings, values) : null;
    const reason = !parsed.ok ? parsed.error.kind : gap ? `${gap.kind}-folder` : null;
    if (refused) {
      expect(reason).toBe(refused);
      // Text that does not parse is never stored, so the planner never sees it.
      if (!parsed.ok) expect(normalizeBatchExportSettings(settings).folderTemplate).toBeUndefined();
      return;
    }
    expect(reason).toBeNull();
    expect(planConfiguredBatchExportNames([subject], 'Shop Spring', normalizeBatchExportSettings(settings), undefined, undefined, values)
      .map(entry => entry.fileName)).toEqual([path]);
  });

  it('refuses {look} without a Look before export', () => {
    expect(batchExportFolderTemplateGap([front], 'Shop', settingsWith('{look}'))).toEqual({ kind: 'look' });
  });
});

describe('subfolder template: de-collision per folder', () => {
  it('keeps the same file name in two folders and numbers clashes inside one folder', () => {
    const subjects = [
      photo('a1', 'a.jpg', 'SKU1'), photo('b1', 'a.jpg', 'SKU2'), photo('a2', 'a.jpg', 'sku1'), photo('n', 'b.jpg'),
    ];
    expect(planConfiguredBatchExportNames(subjects, 'Shop', settingsWith('{sku}')).map(entry => entry.fileName))
      .toEqual(['SKU1/a.jpg', 'SKU2/a.jpg', 'SKU1/a (2).jpg', 'b/b.jpg']);
  });

  it('numbers {seq} within each folder', () => {
    const subjects = [photo('1', 'x.jpg', 'S1'), photo('2', 'y.jpg', 'S2'), photo('3', 'z.jpg', 'S1')];
    const settings = settingsWith('{sku}', { namingPattern: 'template', nameTemplate: '{sku}-{seq:2}' });
    expect(planConfiguredBatchExportNames(subjects, 'Shop', settings).map(entry => entry.fileName))
      .toEqual(['S1/S1-01.jpg', 'S2/S2-01.jpg', 'S1/S1-02.jpg']);
  });

  it('plans afresh instead of reusing a resumed plan when the subfolder pattern changed', () => {
    const subjects = [photo('1', 'x.jpg', 'S1')];
    const previous = { settings: DEFAULT_BATCH_EXPORT_SETTINGS, names: [{ id: '1', title: 'x.jpg', fileName: 'x.jpg' }] };
    expect(planConfiguredBatchExportNames(subjects, 'Shop', settingsWith('{sku}'), previous)[0]!.fileName).toBe('S1/x.jpg');
    const same = { settings: settingsWith('{sku}'), names: [{ id: '1', title: 'x.jpg', fileName: 'S1/x (2).jpg' }] };
    expect(planConfiguredBatchExportNames(subjects, 'Shop', settingsWith('{sku}'), same)[0]!.fileName).toBe('S1/x (2).jpg');
  });
});

describe('subfolder template: absent means main\'s plans', () => {
  // Captured from main's planner (d4776c895f) for these subjects: every fixed pattern and a template, with and without
  // a catalogue. A settings record without the key must keep planning exactly these names.
  const subjects = [
    photo('1', 'Front.png', 'TEE-1'), photo('2', 'Back.png', 'TEE-1'), photo('3', 'Front.png'),
    photo('4', 'con.jpg'), photo('5', 'Side.png', 'TEE/2'),
  ];
  const catalogue = [photo('8', 'Front.png'), photo('9', 'Extra.png', 'TEE-1'), ...subjects];
  const patterns: readonly BatchExportNamingPattern[] = ['title', 'sku', 'project-seq', 'title-seq', 'prefix-title', 'prefix-seq'];
  const expected: Record<string, readonly string[]> = {
    title: ['Front.jpg', 'Back.jpg', 'Front (2).jpg', '_con.jpg', 'Side.jpg'],
    sku: ['TEE-1.jpg', 'TEE-1_2.jpg', 'Front.jpg', '_con.jpg', 'TEE-2.jpg'],
    'project-seq': ['Shop_001.jpg', 'Shop_002.jpg', 'Shop_003.jpg', 'Shop_004.jpg', 'Shop_005.jpg'],
    'title-seq': ['Front_001.jpg', 'Back_002.jpg', 'Front_003.jpg', '_con_004.jpg', 'Side_005.jpg'],
    'prefix-title': ['catalogue_Front.jpg', 'catalogue_Back.jpg', 'catalogue_Front (2).jpg', 'catalogue__con.jpg', 'catalogue_Side.jpg'],
    'prefix-seq': ['catalogue_001.jpg', 'catalogue_002.jpg', 'catalogue_003.jpg', 'catalogue_004.jpg', 'catalogue_005.jpg'],
    template: ['TEE-1-1.jpg', 'TEE-1-2.jpg', 'Front-1.jpg', '_con-1.jpg', 'TEE-2-1.jpg'],
  };

  const expectedWithCatalogue: Record<string, readonly string[]> = {
    title: ['Front (2).jpg', 'Back.jpg', 'Front (3).jpg', '_con.jpg', 'Side.jpg'],
    sku: ['TEE-1_2.jpg', 'TEE-1_3.jpg', 'Front_2.jpg', '_con.jpg', 'TEE-2.jpg'],
    'project-seq': expected['project-seq']!,
    'title-seq': expected['title-seq']!,
    'prefix-title': ['catalogue_Front (2).jpg', 'catalogue_Back.jpg', 'catalogue_Front (3).jpg', 'catalogue__con.jpg', 'catalogue_Side.jpg'],
    'prefix-seq': expected['prefix-seq']!,
    template: ['TEE-1-2.jpg', 'TEE-1-3.jpg', 'Front-1 (2).jpg', '_con-1.jpg', 'TEE-2-1.jpg'],
  };

  it.each([...patterns, 'template' as const])('%s', pattern => {
    const settings: BatchExportSettings = {
      ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: pattern,
      ...(pattern === 'template' ? { nameTemplate: '{sku}-{position}' } : {}),
    };
    const names = (context?: readonly NamedExportSubject[]) =>
      planConfiguredBatchExportNames(subjects, 'Shop', settings, undefined, context).map(entry => entry.fileName);
    expect(names()).toEqual(expected[pattern]);
    expect(names(catalogue)).toEqual(expectedWithCatalogue[pattern]);
  });
});

describe('subfolder template: stored settings', () => {
  it('reads a record as main writes it unchanged and keeps the key only when it parses', () => {
    const mainRecord = JSON.stringify({ ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku', includeExportListCsv: true });
    const read = readRememberedBatchExportSettings({ getItem: () => mainRecord });
    expect(read).toEqual({ ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku', includeExportListCsv: true });
    expect('folderTemplate' in read).toBe(false);
    const stored = new Map<string, string>();
    const storage = { setItem: (key: string, value: string) => { stored.set(key, value); } };
    writeRememberedBatchExportSettings(read, storage);
    expect(stored.get(BATCH_EXPORT_SETTINGS_STORAGE_KEY)).toBe(mainRecord);
    writeRememberedBatchExportSettings({ ...read, folderTemplate: ' {sku} ' }, storage);
    expect(JSON.parse(stored.get(BATCH_EXPORT_SETTINGS_STORAGE_KEY)!).folderTemplate).toBe('{sku}');
    writeRememberedBatchExportSettings({ ...read, folderTemplate: '{seq}' }, storage);
    expect(stored.get(BATCH_EXPORT_SETTINGS_STORAGE_KEY)).toBe(mainRecord);
  });
});

interface MemoryFolder {
  readonly handle: FileSystemDirectoryHandle;
  readonly files: Map<string, Blob>;
  readonly children: Map<string, MemoryFolder>;
  readonly getDirectoryHandle: ReturnType<typeof vi.fn<(name: string, options?: FileSystemGetDirectoryOptions) => Promise<FileSystemDirectoryHandle>>>;
}

/** A folder handle in memory: files by name, subfolders made on request and counted. */
function memoryFolder(existing: readonly string[] = []): MemoryFolder {
  const files = new Map<string, Blob>(existing.map(name => [name, new Blob(['old'])]));
  const children = new Map<string, MemoryFolder>();
  const getDirectoryHandle = vi.fn(async (name: string, options?: FileSystemGetDirectoryOptions): Promise<FileSystemDirectoryHandle> => {
    let child = children.get(name);
    if (!child) {
      if (!options?.create) throw new DOMException('Missing', 'NotFoundError');
      children.set(name, child = memoryFolder());
    }
    return child.handle;
  });
  const handle = {
    async *keys() { yield* files.keys(); yield* children.keys(); },
    getDirectoryHandle,
    async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
      if (children.has(name)) throw new DOMException('Directory', 'TypeMismatchError');
      if (!files.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
      if (!files.has(name)) files.set(name, new Blob([]));
      return {
        getFile: async () => new File([files.get(name)!], name),
        createWritable: async () => {
          let pending = new Blob([]);
          return {
            write: async (file: Blob) => { pending = file; },
            close: async () => { files.set(name, pending); },
            abort: async () => {},
          };
        },
      };
    },
  } as unknown as FileSystemDirectoryHandle;
  return { handle, files, children, getDirectoryHandle };
}

describe('subfolder template: delivery', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('makes each subfolder once and applies existing names inside it', async () => {
    const root = memoryFolder();
    const planned = ['SKU1/a.jpg', 'SKU2/a.jpg', 'SKU1/b.jpg', 'top.jpg'];
    const written: string[] = [];
    const folder = await createFolderDelivery(root.handle, {
      plannedNames: planned, onFileWritten: (_planned, actual) => { written.push(actual); },
    });
    // A file already in SKU2 keeps its bytes; ours is numbered beside it.
    await root.handle.getDirectoryHandle('SKU2', { create: true });
    root.children.get('SKU2')!.files.set('a.jpg', new Blob(['old']));
    root.getDirectoryHandle.mockClear();
    for (const name of planned) await folder.write(new File([name], 'ignored'), name, () => true);
    expect(root.getDirectoryHandle.mock.calls.map(call => call[0])).toEqual(['SKU1', 'SKU2']);
    expect(written).toEqual(['SKU1/a.jpg', 'SKU2/a (2).jpg', 'SKU1/b.jpg', 'top.jpg']);
    expect([...root.children.get('SKU1')!.files.keys()]).toEqual(['a.jpg', 'b.jpg']);
    expect(await root.children.get('SKU2')!.files.get('a.jpg')!.text()).toBe('old');
    expect([...root.files.keys()]).toEqual(['top.jpg']);
  });

  const refs = ([['r1', 'a.jpg', 'SKU1'], ['r2', 'a.jpg', 'SKU2'], ['r3', 'b.jpg', 'SKU1']] as const).map(([id, title, sku]) => ({
    id, title, width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 0,
    source: { kind: 'snapshot', tileDocumentId: id }, product: { sku },
  })) as unknown as LibraryDocumentRef[];

  function run(destination: { kind: 'folder'; directory: FileSystemDirectoryHandle } | { kind: 'zip' }) {
    const settings = normalizeBatchExportSettings(settingsWith('{sku}', { includeExportListCsv: true }));
    vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(
      async (ref, name) => ({ file: new File([ref.id], name), width: 10, height: 20 }),
    );
    return runConfiguredBatchExport({
      project: { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: refs } as never,
      scope: 'Selected',
      refs,
      names: planConfiguredBatchExportNames(refs, 'Shop', settings),
      settings,
      destination,
      resolveDocumentFile: async () => null,
      runBatch: async (_project, _scope, documents, deps) => ({
        ...await runControlledProjectExport(documents, deps, {
          current: () => true, sourceCurrent: () => true, sourceChangedReason: 'Source changed', progress: vi.fn(),
        }),
        current: () => true,
      }),
      request: { current: () => true },
    });
  }

  it('writes subfolders and the relative path into the export list in a folder', async () => {
    const root = memoryFolder();
    const outcome = await run({ kind: 'folder', directory: root.handle });
    expect(outcome?.summary.succeeded).toBe(3);
    expect(root.getDirectoryHandle).toHaveBeenCalledTimes(2);
    expect(await root.children.get('SKU1')!.files.get('a.jpg')!.text()).toBe('r1');
    expect(await root.children.get('SKU2')!.files.get('a.jpg')!.text()).toBe('r2');
    const list = await root.files.get('export-list.csv')!.text();
    expect(list.split('\r\n').slice(1, 4).map(row => row.split(',')[0])).toEqual(['"SKU1/a.jpg"', '"SKU2/a.jpg"', '"SKU1/b.jpg"']);
  });

  it('writes the same paths into a ZIP', async () => {
    let archive = null as Blob | null;
    const staged = new Map<string, Blob>();
    const zipDirectory = {
      async *keys() {},
      getFileHandle: async (name: string) => ({
        getFile: async () => new File([staged.get(name)!], name),
        createWritable: async () => {
          const chunks: BlobPart[] = [];
          let position = 0;
          return {
            write: async (bytes: Uint8Array) => { chunks.push(bytes.slice()); position += bytes.length; },
            truncate: async () => {},
            seek: async () => {},
            close: async () => { staged.set(name, new Blob(chunks)); },
            abort: async () => {},
            get position() { return position; },
          };
        },
      }),
      removeEntry: async () => {},
    };
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => zipDirectory }) } });
    const encode = await import('@/lib/export/exportFormats');
    vi.spyOn(encode, 'downloadBlob').mockImplementation((blob) => { archive = blob; });
    expect((await run({ kind: 'zip' }))?.summary.succeeded).toBe(3);
    const entries = unzipSync(new Uint8Array(await archive!.arrayBuffer()));
    expect(Object.keys(entries)).toEqual(['SKU1/a.jpg', 'SKU2/a.jpg', 'SKU1/b.jpg', 'export-list.csv']);
    expect(strFromU8(entries['export-list.csv']!)).toContain('"SKU2/a.jpg"');
  });
});

describe('subfolder template: delivery refuses paths that leave the folder', () => {
  it.each(['../escape.jpg', './a.jpg', 'a/b/c.jpg', 'a\\b/c.jpg'])('%s', async name => {
    const root = memoryFolder();
    const folder = await createFolderDelivery(root.handle, { plannedNames: [name] });
    await expect(folder.write(new File(['x'], 'x.jpg'), name, () => true)).rejects.toThrow(/can’t be used as a file name/u);
    expect(root.getDirectoryHandle).not.toHaveBeenCalled();
    expect(root.files.size + root.children.size).toBe(0);
  });
});
