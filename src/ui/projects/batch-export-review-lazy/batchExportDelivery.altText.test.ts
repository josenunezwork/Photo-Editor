import { afterEach, describe, expect, it, vi } from 'vitest';

import { runControlledProjectExport } from '@/lib/library/batchExport';
import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { resetSessionDownloadedNamesForTests, runConfiguredBatchExport } from './batchExportDelivery';
import * as conversion from './convertBatchExportFile';

const refs = [
  { id: 'a', title: 'Steel locker', product: { sku: 'LK-1', imagePosition: 1 } },
  { id: 'b', title: '=HYPERLINK("x")' },
  { id: 'c', title: 'The "Classic" box', product: { handle: 'classic-box', imagePosition: 1 } },
].map(ref => ({
  ...ref, width: 10, height: 20, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${ref.id}`, fidelity: 'editable' },
})) as LibraryDocumentRef[];

afterEach(() => {
  vi.restoreAllMocks();
  resetSessionDownloadedNamesForTests();
});

async function exportList(settings: BatchExportSettings): Promise<string | undefined> {
  const files = new Map<string, Blob>();
  vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(
    async (ref, name) => ({ file: new File([ref.id], name), width: 640, height: 480 }),
  );
  const directory = {
    async *keys() { yield* files.keys(); },
    async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
      if (!files.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
      return {
        getFile: async () => new File([files.get(name) ?? ''], name),
        createWritable: async () => {
          let pending: Blob;
          return {
            write: async (file: Blob) => { pending = file; },
            close: async () => { files.set(name, pending); },
            abort: async () => {},
          };
        },
      };
    },
  } as unknown as FileSystemDirectoryHandle;
  const current = () => true;
  await runConfiguredBatchExport({
    project: { id: 'p', name: 'Shop', createdAt: 1, updatedAt: 1, documents: refs } as never,
    scope: 'Selected',
    refs,
    names: refs.map(ref => ({ id: ref.id, title: ref.title, fileName: `${ref.id}.jpg` })),
    settings,
    destination: { kind: 'folder', directory },
    resolveDocumentFile: async () => null,
    runBatch: async (_project, _scope, documents, deps) => ({
      ...await runControlledProjectExport(documents, deps, {
        current, sourceCurrent: () => true, sourceChangedReason: 'changed', progress: vi.fn(),
      }),
      current,
    }),
    request: { current },
  });
  return files.get('export-list.csv')?.text();
}

describe('export list alt text through delivery', () => {
  it('writes one trailing Alt Text column for each written photo', async () => {
    const csv = await exportList({
      ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportListCsv: true, altTextTemplate: '{title} on white, {width}x{height} #{seq} {project}',
    });
    expect(csv).toBe([
      '"File Name","SKU","Width","Height","Pixel Size","Alt Text"',
      '"a.jpg","LK-1","640","480","640x480","Steel locker on white, 640x480 #001 Shop"',
      '"b.jpg","","640","480","640x480","\'=HYPERLINK(""x"") on white, 640x480 #002 Shop"',
      '"c.jpg","classic-box","640","480","640x480","The ""Classic"" box on white, 640x480 #003 Shop"',
    ].join('\r\n') + '\r\n');
  });

  it('without a template, or with the list off, writes exactly what main writes', async () => {
    const mainCsv = [
      '"File Name","SKU","Width","Height","Pixel Size"',
      '"a.jpg","LK-1","640","480","640x480"',
      '"b.jpg","","640","480","640x480"',
      '"c.jpg","classic-box","640","480","640x480"',
    ].join('\r\n') + '\r\n';
    expect(await exportList({ ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportListCsv: true })).toBe(mainCsv);
    vi.restoreAllMocks();
    expect(await exportList({ ...DEFAULT_BATCH_EXPORT_SETTINGS, altTextTemplate: '{title}' })).toBeUndefined();
    vi.restoreAllMocks();
    // A template that no longer parses (hand-built settings) adds no column rather than an empty one.
    expect(await exportList({ ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportListCsv: true, altTextTemplate: '{look}' })).toBe(mainCsv);
  });
});
