import { afterEach, describe, expect, it, vi } from 'vitest';

import { runControlledProjectExport } from '@/lib/library/batchExport';
import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportDestination, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import { runConfiguredBatchExport, type ConfiguredBatchExportInput } from './batchExportDelivery';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import * as conversion from './convertBatchExportFile';
import type { PresetExportRun } from './exportPresetBatch';

// The over-limit line of a several-preset export uses its own copy and names each photo as written, so a photo
// renamed on a clash is named by its new name. Three synthetic photos; no photo data is read.

const photos: LibraryDocumentRef[] = Array.from({ length: 3 }, (_, index) => ({
  id: `p${index}`, title: `Photo ${index}`, width: 3000, height: 2000, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
} as LibraryDocumentRef));
const project: LibraryProject = { id: 'shop', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: photos };
const capped: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'jpeg', maxFileKb: 500 };
const names = (prefix = '') => photos.map(ref => ({ id: ref.id, title: ref.title, fileName: `${prefix}${ref.id}.jpg` }));

interface MemoryDirectory {
  readonly handle: FileSystemDirectoryHandle;
  readonly files: Map<string, Blob>;
  readonly dirs: Map<string, MemoryDirectory>;
}

function memoryDirectory(existing: readonly string[] = [], subdirs: Readonly<Record<string, readonly string[]>> = {}): MemoryDirectory {
  const files = new Map<string, Blob>(existing.map(name => [name, new Blob(['old'])]));
  const dirs = new Map<string, MemoryDirectory>(Object.entries(subdirs).map(([name, inside]) => [name, memoryDirectory(inside)]));
  const handle = {
    kind: 'directory',
    async *keys() { yield* files.keys(); yield* dirs.keys(); },
    async getDirectoryHandle(name: string) {
      let dir = dirs.get(name);
      if (!dir) { dir = memoryDirectory(); dirs.set(name, dir); }
      return dir.handle;
    },
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (!files.has(name)) {
        if (!options?.create) throw new DOMException('Missing', 'NotFoundError');
        files.set(name, new Blob([]));
      }
      return {
        getFile: async () => new File([files.get(name) ?? ''], name),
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
    async removeEntry(name: string) { files.delete(name); },
  };
  return { handle: handle as unknown as FileSystemDirectoryHandle, files, dirs };
}

function mockConversion(over: ReadonlySet<string>) {
  vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name, settings) => {
    const missed = settings.maxFileKb !== undefined && over.has(ref.id);
    return {
      file: new File([`${ref.id}|${settings.maxFileKb ?? 'none'}`], name), width: 10, height: 20,
      ...(missed ? { overFileSizeCap: { bytes: 999_999, capKb: settings.maxFileKb ?? 0 } } : {}),
    };
  });
}

function exportInput(destination: BatchExportDestination, extra: Partial<ConfiguredBatchExportInput> = {}): ConfiguredBatchExportInput {
  return {
    project, scope: 'Selected', refs: photos, names: names(), settings: capped, destination,
    resolveDocumentFile: async () => null,
    runBatch: async (_project, _scope, refs, deps) => ({
      ...await runControlledProjectExport(refs, deps, {
        current: () => true, sourceCurrent: () => true, sourceChangedReason: 'Source changed', progress: vi.fn(),
      }),
      current: () => true,
    }),
    request: { current: () => true },
    ...extra,
  };
}

async function contents(files: Map<string, Blob>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, blob] of files) out[name] = await blob.text();
  return out;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('over-limit lines name photos as written', () => {
  it('a two-preset export: preset B names its two over-limit photos with the over-limit copy, the renamed one by its written name', async () => {
    mockConversion(new Set(['p0', 'p2']));
    // B's folder already holds b-p2.jpg, so keep-both writes B's p2 under another name.
    const root = memoryDirectory([], { B: ['b-p2.jpg'] });
    const overCap = vi.spyOn(COPY.presets.several, 'overCap');
    const runs: PresetExportRun[] = [
      { presetId: 'a', presetName: 'A', folderName: 'A', settings: { ...capped, maxFileKb: undefined }, names: names('a-') },
      { presetId: 'b', presetName: 'B', folderName: 'B', settings: capped, names: names('b-') },
    ];
    const summaries: string[] = [];
    await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: root.handle }, {
      settings: { ...capped, conflictPolicy: 'keep-both' }, presetRuns: runs.map(run => ({ ...run, settings: { ...run.settings, conflictPolicy: 'keep-both' } })),
      onPresetsSettled: summary => summaries.push(summary),
    }));
    const bFiles = Object.keys(await contents(root.dirs.get('B')!.files));
    const renamed = bFiles.find(name => name !== 'b-p2.jpg' && name.startsWith('b-p2'));
    expect(renamed).toBeDefined();
    expect(renamed).not.toBe('b-p2.jpg');
    expect(await root.dirs.get('B')!.files.get(renamed!)!.text()).toBe('p2|500');
    const results = runs.map(run => ({ presetName: run.presetName, folderName: run.folderName, status: 'completed' as const, exported: 3, failed: 0 }));
    expect(summaries).toEqual([[
      COPY.presets.several.summary(results, false),
      `In B, 2 photos are over 500 KB: “b-p0.jpg”, “${renamed}”.`,
    ].join(' ')]);
    // Reached once: only preset B has photos over its limit.
    expect(overCap).toHaveBeenCalledTimes(1);
  });

  it('a one-preset over-limit line is as before', async () => {
    mockConversion(new Set(['p1']));
    const lines: string[] = [];
    await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: memoryDirectory().handle }, {
      onOverFileSizeCap: line => lines.push(line),
    }));
    expect(lines).toEqual(['1 photo is over 500 KB: “p1.jpg”.']);
  });

  it('an export with no limit says nothing and writes the same files', async () => {
    mockConversion(new Set(['p1']));
    const root = memoryDirectory();
    const lines: string[] = [];
    const outcome = await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: root.handle }, {
      settings: { ...capped, maxFileKb: undefined }, onOverFileSizeCap: line => lines.push(line),
    }));
    expect(lines).toEqual([]);
    expect(outcome?.summary.succeeded).toBe(3);
    expect(outcome?.delivery?.written).toEqual(['p0', 'p1', 'p2']);
    expect(await contents(root.files)).toEqual({ 'p0.jpg': 'p0|none', 'p1.jpg': 'p1|none', 'p2.jpg': 'p2|none' });
  });
});
