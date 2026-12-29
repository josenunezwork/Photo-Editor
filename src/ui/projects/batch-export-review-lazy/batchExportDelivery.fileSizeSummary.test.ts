import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { runControlledProjectExport } from '@/lib/library/batchExport';
import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportDestination, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import { captureDeliveryHeads, recordProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import { runConfiguredBatchExport, type ConfiguredBatchExportInput } from './batchExportDelivery';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import * as conversion from './convertBatchExportFile';
import * as keptPictures from './keptMethodPictures';
import type { PresetExportRun } from './exportPresetBatch';
import * as ownExports from './replaceOwnExports';

/** Five synthetic photos; no photo data is read. */
const photos: LibraryDocumentRef[] = Array.from({ length: 5 }, (_, index) => ({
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

function memoryDirectory(existing: readonly string[] = []): MemoryDirectory {
  const files = new Map<string, Blob>(existing.map(name => [name, new Blob(['old'])]));
  const dirs = new Map<string, MemoryDirectory>();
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

/**
 * The convert step as production reports it: photos in `over` miss the asked limit and carry `overFileSizeCap`.
 * `reached` counts the convert results that carried it, so a test shows the delivery path was given the field.
 */
function mockConversion(over: ReadonlySet<string>) {
  const reached = { overCap: 0 };
  vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name, settings) => {
    const missed = settings.maxFileKb !== undefined && over.has(ref.id);
    if (missed) reached.overCap += 1;
    return {
      file: new File([`${ref.id}|${settings.maxFileKb ?? 'none'}`], name), width: 10, height: 20,
      ...(missed ? { overFileSizeCap: { bytes: 999_999, capKb: settings.maxFileKb ?? 0 } } : {}),
    };
  });
  return reached;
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

describe('photos still over the file-size limit at the end of an export', () => {
  it('names the two over-limit photos of five and the limit, once, and still exports all five unchanged', async () => {
    const reached = mockConversion(new Set(['p1', 'p3']));
    const root = memoryDirectory();
    const lines: string[] = [];
    const outcome = await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: root.handle }, {
      onOverFileSizeCap: line => lines.push(line),
    }));
    expect(reached.overCap).toBe(2);
    expect(lines).toEqual([COPY.fileSize.overCapSummary(['p1.jpg', 'p3.jpg'], 500)]);
    expect(lines[0]).toBe('2 photos are over 500 KB: “p1.jpg”, “p3.jpg”.');
    expect(outcome?.summary.succeeded).toBe(5);
    expect(outcome?.delivery?.written).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
    expect(await contents(root.files)).toEqual(Object.fromEntries(photos.map(ref => [`${ref.id}.jpg`, `${ref.id}|500`])));
  });

  it('says nothing and returns the same outcome when no limit is set or every photo met it', async () => {
    for (const [settings, over] of [[{ ...capped, maxFileKb: undefined }, new Set(['p1'])], [capped, new Set<string>()]] as const) {
      mockConversion(over);
      const lines: string[] = [];
      const withCallback = await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: memoryDirectory().handle }, {
        settings, onOverFileSizeCap: line => lines.push(line),
      }));
      const without = await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: memoryDirectory().handle }, { settings }));
      expect(lines).toEqual([]);
      expect({ ...withCallback, current: null }).toEqual({ ...without, current: null });
      vi.restoreAllMocks();
    }
  });

  it('names only photos that were written: one left alone by the clash choice is not listed', async () => {
    mockConversion(new Set(['p1', 'p3']));
    const root = memoryDirectory(['p3.jpg']);
    const lines: string[] = [];
    const outcome = await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: root.handle }, {
      settings: { ...capped, conflictPolicy: 'skip' }, onOverFileSizeCap: line => lines.push(line),
    }));
    expect(outcome?.delivery?.written).not.toContain('p3');
    expect(lines).toEqual([COPY.fileSize.overCapSummary(['p1.jpg'], 500)]);
  });

  it('adds one line per preset, each with its own limit, to the several-preset summary', async () => {
    const reached = mockConversion(new Set(['p0', 'p4']));
    const root = memoryDirectory();
    const runs: PresetExportRun[] = [
      { presetId: 'site', presetName: 'Site', folderName: 'Site', settings: { ...capped, maxFileKb: 300 }, names: names() },
      { presetId: 'plain', presetName: 'Plain', folderName: 'Plain', settings: { ...capped, maxFileKb: undefined }, names: names() },
      { presetId: 'market', presetName: 'Market', folderName: 'Market', settings: { ...capped, maxFileKb: 1500 }, names: names('m-') },
    ];
    const summaries: string[] = [];
    const single: string[] = [];
    await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: root.handle }, {
      presetRuns: runs, onPresetsSettled: summary => summaries.push(summary), onOverFileSizeCap: line => single.push(line),
    }));
    expect(reached.overCap).toBe(4);
    const results = runs.map(run => ({ presetName: run.presetName, folderName: run.folderName, status: 'completed' as const, exported: 5, failed: 0 }));
    expect(summaries).toEqual([[
      COPY.presets.several.summary(results, false),
      COPY.presets.several.overCap('Site', COPY.fileSize.overCapSummary(['p0.jpg', 'p4.jpg'], 300)),
      COPY.presets.several.overCap('Market', COPY.fileSize.overCapSummary(['m-p0.jpg', 'm-p4.jpg'], 1500)),
    ].join(' ')]);
    expect(single).toEqual([]);
  });

  it('still calls onOverFileSizeCap when exporting several destinations without onPresetsSettled', async () => {
    mockConversion(new Set(['p0', 'p4']));
    const root = memoryDirectory();
    const runs: PresetExportRun[] = [
      { presetId: 'site', presetName: 'Site', folderName: 'Site', settings: { ...capped, maxFileKb: 200 }, names: names() },
      { presetId: 'plain', presetName: 'Plain', folderName: 'Plain', settings: { ...capped, maxFileKb: undefined }, names: names() },
    ];
    const overLines: string[] = [];
    await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: root.handle }, {
      presetRuns: runs,
      onOverFileSizeCap: line => overLines.push(line),
    }));
    expect(overLines).toEqual([COPY.presets.several.overCap('Site', COPY.fileSize.overCapSummary(['p0.jpg', 'p4.jpg'], 200))]);
  });

  it('keeps the several-preset summary exactly as before when no preset missed its limit', async () => {
    mockConversion(new Set());
    const runs: PresetExportRun[] = ['A', 'B'].map(name => ({ presetId: name, presetName: name, folderName: name, settings: capped, names: names() }));
    const summaries: string[] = [];
    await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: memoryDirectory().handle }, {
      presetRuns: runs, onPresetsSettled: summary => summaries.push(summary),
    }));
    const results = runs.map(run => ({ presetName: run.presetName, folderName: run.folderName, status: 'completed' as const, exported: 5, failed: 0 }));
    expect(summaries).toEqual([COPY.presets.several.summary(results, false)]);
  });
});

describe('kept photos whose look could not be drawn again', () => {
  const png: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: 'full' };
  const undrawn = () => vi.spyOn(keptPictures, 'openKeptMethodPictures').mockImplementation(() => ({ read: async () => null, undrawn: new Set(['p1', 'p3']), dispose: () => {} }));

  it('names each one written, after one export and once after several sizes', async () => {
    mockConversion(new Set());
    undrawn();
    const lines: string[] = [], onSavedPicturesUsed = (line: string) => { lines.push(line); };
    await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: memoryDirectory(['p3.jpg']).handle }, { settings: { ...png, conflictPolicy: 'skip' }, onSavedPicturesUsed }));
    expect(lines).toEqual(['1 photo was exported as it was saved, because its look could not be drawn again: “p1.jpg”. The colors or edges can differ slightly.']);
    lines.length = 0;
    const presetRuns = ['A', 'B'].map(name => ({ presetId: name, presetName: name, folderName: name, settings: png, names: names() }));
    await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: memoryDirectory().handle }, { presetRuns, onSavedPicturesUsed }));
    expect(lines).toEqual([COPY.savedPictureSummary(['p1.jpg', 'p3.jpg'])]);
  });

  it('says nothing when every kept photo was drawn, or the export was no exact one', async () => {
    mockConversion(new Set());
    const lines: string[] = [], onSavedPicturesUsed = (line: string) => { lines.push(line); };
    await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: memoryDirectory().handle }, { settings: png, onSavedPicturesUsed }));
    const opened = undrawn();
    await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: memoryDirectory().handle }, { onSavedPicturesUsed }));
    expect(opened).not.toHaveBeenCalled();
    expect(lines).toEqual([]);
  });
});

it('names files an earlier export left behind, but not after an export of only some photos', async () => {
  mockConversion(new Set());
  const look = vi.spyOn(ownExports, 'findEarlierExportFilesNotWritten').mockResolvedValue(['old.jpg']);
  const settings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, conflictPolicy: 'replace' };
  const lines: string[] = [], onFilesStayed = (line: string) => { lines.push(line); };
  await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: memoryDirectory().handle }, { settings, onFilesStayed }));
  expect(lines).toEqual([COPY.earlierExportFiles(['old.jpg'])]);

  // The other four are in the folder as they should be: this export was a part, and nothing is left over.
  await recordProjectDeliveryHeads({
    projectId: project.id, projectCreatedAt: project.createdAt, receiptId: 'r1', at: 2,
    heads: captureDeliveryHeads(photos), delivered: photos.map(ref => ref.id),
  });
  await runConfiguredBatchExport(exportInput({ kind: 'folder', directory: memoryDirectory().handle }, {
    settings, onFilesStayed, refs: photos.slice(0, 1), names: names().slice(0, 1),
  }));
  expect(look).toHaveBeenCalledOnce();
  expect(lines).toHaveLength(1);
});
