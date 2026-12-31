// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { forgetProjectRowsForTests } from '@/lib/library/projectRows';
import { File as NodeFile } from 'node:buffer';

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as batchExport from '@/lib/library/batchExport';
import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportDestination } from '@/lib/library/batchExportSettings';
import { loadProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { readProjectExportActivity } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import * as exportRecords from '@/ui/projects/projectBatchExportRecords';
import * as workflow from '@/ui/projects/useProjectBatchExportWorkflow';

import { runConfiguredBatchExport } from './batchExportDelivery';
import * as conversion from './convertBatchExportFile';
import type { PresetExportRun } from './exportPresetBatch';

// Synthetic photos and an in-memory origin-private folder: nothing is written to disk or a chosen folder.
const downloads = vi.hoisted(() => ({ names: [] as string[], fail: false }));
/** Every staged archive's close fails while set, as a full or lost disk does. */
const disk = { closeFails: false };
vi.mock('@/lib/export/exportFormats', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/export/exportFormats')>(),
  downloadBlob: (_blob: Blob, name: string) => {
    if (downloads.fail) throw new Error('download refused');
    downloads.names.push(name);
  },
}));

/** Three synthetic photos; no photo data is read. */
const photos: LibraryDocumentRef[] = Array.from({ length: 3 }, (_, index) => ({
  id: `p${index}`, title: `Photo ${index}`, width: 30, height: 20, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
} as LibraryDocumentRef));
const project: LibraryProject = { id: 'library-project-cat', name: 'Catalogue', createdAt: 7, updatedAt: 7, documents: photos };
const names = photos.map(ref => ({ id: ref.id, title: ref.title, fileName: `${ref.id}.png` }));
const runs: PresetExportRun[] = ['Site', 'Market', 'Print'].map(name => ({
  presetId: name, presetName: name, folderName: name, settings: DEFAULT_BATCH_EXPORT_SETTINGS, names,
}));

/** An in-memory origin-private folder: the staged ZIP appends, truncates and seeks like the real writable. */
function memoryDirectory() {
  const files = new Map<string, Uint8Array[]>();
  const dirs = new Map<string, FileSystemDirectoryHandle>();
  const handle = {
    kind: 'directory',
    async *keys() { yield* files.keys(); yield* dirs.keys(); },
    async getDirectoryHandle(name: string) {
      if (!dirs.has(name)) dirs.set(name, memoryDirectory().handle);
      return dirs.get(name)!;
    },
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (!files.has(name)) {
        if (!options?.create) throw new DOMException('Missing', 'NotFoundError');
        files.set(name, []);
      }
      return {
        getFile: async () => new File(files.get(name)! as BlobPart[], name),
        createWritable: async () => {
          const chunks: Uint8Array[] = [];
          return {
            write: async (bytes: Uint8Array | Blob) => {
              chunks.push(bytes instanceof Blob ? new Uint8Array(await bytes.arrayBuffer()) : bytes.slice());
            },
            truncate: async (size: number) => {
              const all = new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer()).slice(0, size);
              chunks.splice(0, chunks.length, all);
            },
            seek: async () => {},
            close: async () => {
              if (disk.closeFails) throw new Error('disk gone');
              files.set(name, chunks);
            },
            abort: async () => {},
          };
        },
      };
    },
    async removeEntry(name: string) { files.delete(name); dirs.delete(name); },
  };
  return { handle: handle as unknown as FileSystemDirectoryHandle, files, dirs };
}

/** Counts conversions; `onConvert` lets a test stop the export at a chosen photo. */
function mockConversion(onConvert: (count: number) => void = () => {}) {
  let count = 0;
  vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name) => {
    count += 1;
    onConvert(count);
    // Node's File: jsdom's Blob slices have no arrayBuffer(), which the ZIP writer reads.
    return { file: new NodeFile([`${ref.id}|${name}`], name) as unknown as File, width: 10, height: 20 };
  });
}

let opfs = memoryDirectory();

function setupHook() {
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  return renderHook(() => workflow.useProjectBatchExportWorkflow('detail', project.id));
}

type RunBatch = Parameters<typeof runConfiguredBatchExport>[0]['runBatch'];

async function exportWith(destination: BatchExportDestination, request: { current: () => boolean }, presetRuns?: readonly PresetExportRun[],
  wrapRun: (run: RunBatch) => RunBatch = run => run) {
  const hook = setupHook();
  const summaries: string[] = [];
  let outcome = null as Awaited<ReturnType<typeof runConfiguredBatchExport>>;
  await act(async () => {
    outcome = await runConfiguredBatchExport({
      project, scope: 'All photos', refs: photos, names, settings: DEFAULT_BATCH_EXPORT_SETTINGS, destination,
      resolveDocumentFile: async () => null,
      runBatch: wrapRun(hook.result.current.run),
      request,
      ...(presetRuns ? { presetRuns, onPresetsSettled: (line: string) => summaries.push(line) } : {}),
    });
  });
  return { outcome, summaries };
}

/** What the two stores hold, with timestamps and random ids reduced to their shape. */
async function recorded() {
  const receipts = readProjectExportActivity().map(({ id, at, ...rest }) => ({ ...rest, id: typeof id, at: typeof at }));
  const ledger = await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt });
  return { receipts, heads: ledger ? Object.keys(ledger.heads).sort() : [] };
}

/**
 * Runs the export and presses its own Stop (the hook's `stop`, as the Stop button does) while photo `atPhoto`
 * (counted across presets, from 1) converts. The conversion waits until Stop has been pressed from a render that shows
 * the running export, then the export carries on and ends.
 */
async function exportStoppedAt(destination: BatchExportDestination, atPhoto: number, presetRuns?: readonly PresetExportRun[]) {
  const hook = setupHook();
  let reached!: () => void;
  const atStop = new Promise<void>(resolve => { reached = resolve; });
  let pressed!: () => void;
  const afterStop = new Promise<void>(resolve => { pressed = resolve; });
  let count = 0;
  vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name) => {
    count += 1;
    if (count === atPhoto) { reached(); await afterStop; }
    return { file: new NodeFile([`${ref.id}|${name}`], name) as unknown as File, width: 10, height: 20 };
  });
  let running = null as ReturnType<typeof runConfiguredBatchExport> | null;
  await act(async () => {
    running = runConfiguredBatchExport({
      project, scope: 'All photos', refs: photos, names, settings: DEFAULT_BATCH_EXPORT_SETTINGS, destination,
      resolveDocumentFile: async () => null,
      runBatch: hook.result.current.run,
      request: { current: () => true },
      ...(presetRuns ? { presetRuns } : {}),
    });
    await atStop;
  });
  expect(hook.result.current.view?.phase).toBe('running');
  act(() => { hook.result.current.stop(); });
  expect(hook.result.current.view?.phase).toBe('stopping');
  pressed();
  let outcome = null as Awaited<ReturnType<typeof runConfiguredBatchExport>>;
  await act(async () => { outcome = await running; });
  return outcome;
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  forgetProjectRowsForTests();
  downloads.names = [];
  downloads.fail = false;
  disk.closeFails = false;
  opfs = memoryDirectory();
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => opfs.handle } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/**
 * Counts calls of the dropped-ZIP branch. Absent on a tree without it (main, for the failing-first run), where it
 * counts nothing and the tests that pin main's records still run unchanged.
 */
function countStoppedArchiveReceipts(): { calls: () => number } {
  if (!('recordDroppedArchiveReceipt' in exportRecords)) return { calls: () => 0 };
  const spy = vi.spyOn(exportRecords, 'recordDroppedArchiveReceipt');
  return { calls: () => spy.mock.calls.length };
}
/** The first photo of preset `preset` (1-based) in a several-preset export. */
const firstPhotoOf = (preset: number) => photos.length * (preset - 1) + 1;
const stoppedNothingSaved = { projectId: project.id, projectCreatedAt: 7, total: 3, requested: 0, failed: 0, unrequested: 3,
  delivery: 'zip', outcome: 'stopped', id: 'string', at: 'number' };

describe('a several-preset ZIP stopped before it is saved leaves one stopped receipt', () => {
  it('three presets, Stop pressed after preset 2: one stopped receipt, nothing requested, no delivery heads', async () => {
    const reached = countStoppedArchiveReceipts();
    const outcome = await exportStoppedAt({ kind: 'zip' }, firstPhotoOf(3), runs);
    expect(outcome?.termination).toBe('stopped');
    expect(downloads.names).toEqual([]);
    expect(await recorded()).toEqual({ receipts: [stoppedNothingSaved], heads: [] });
    // Rule 12: the production Stop path reaches the new branch once for the one dropped ZIP.
    expect(reached.calls()).toBe(1);
  });

  it('Stop pressed during preset 1 also leaves exactly one stopped receipt', async () => {
    const reached = countStoppedArchiveReceipts();
    await exportStoppedAt({ kind: 'zip' }, firstPhotoOf(1), runs);
    expect(await recorded()).toEqual({ receipts: [stoppedNothingSaved], heads: [] });
    expect(reached.calls()).toBe(1);
  });
});

describe('everything else records exactly what main records', () => {
  it('a completed three-preset ZIP: one aggregate receipt and the delivered photos, never the stopped receipt', async () => {
    const reached = countStoppedArchiveReceipts();
    mockConversion();
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(downloads.names).toEqual(['Catalogue.zip']);
    const receipt = { projectId: project.id, projectCreatedAt: 7, total: 3, requested: 3, failed: 0, unrequested: 0,
      delivery: 'zip', outcome: 'completed', id: 'string', at: 'number' };
    expect(await recorded()).toEqual({ receipts: [receipt], heads: ['p0', 'p1', 'p2'] });
    expect(reached.calls()).toBe(0);
  });

  it('a one-preset ZIP stopped at photo 2 keeps its own stopped receipt', async () => {
    const reached = countStoppedArchiveReceipts();
    await exportStoppedAt({ kind: 'zip' }, 2);
    // The shape the dropped several-preset ZIP now reuses: stopped, nothing requested, no delivery heads.
    expect(await recorded()).toEqual({ receipts: [stoppedNothingSaved], heads: [] });
    expect(reached.calls()).toBe(0);
  });

  it('a stopped three-preset folder export emits one aggregate stopped receipt and leaves delivery heads empty', async () => {
    const reached = countStoppedArchiveReceipts();
    const folder = memoryDirectory();
    await exportStoppedAt({ kind: 'folder', directory: folder.handle }, firstPhotoOf(3), runs);
    expect((await recorded()).receipts.map(receipt => [receipt.delivery, receipt.outcome, receipt.requested])).toEqual([
      ['folder', 'stopped', 0],
    ]);
    expect((await recorded()).heads).toEqual([]);
    expect(reached.calls()).toBe(0);
  });

  it('a ZIP that fails to save still records nothing', async () => {
    mockConversion();
    disk.closeFails = true;
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(await recorded()).toEqual({ receipts: [], heads: [] });
  });
});

/** The hook's export throws on its `call`th run (1-based), so that preset gives no outcome; other runs call through. */
function throwOnExport(call: number) {
  const real = batchExport.runControlledProjectExport;
  let count = 0;
  vi.spyOn(batchExport, 'runControlledProjectExport').mockImplementation(async (...args) => {
    count += 1;
    if (count === call) throw new Error('export lost');
    return real(...args);
  });
}
const unconfirmedNothingSaved = { ...stoppedNothingSaved, outcome: 'unconfirmed' };

describe('a several-preset ZIP that ends without Stop never records a stopped receipt', () => {
  it('reference: a one-preset ZIP whose export throws records unconfirmed', async () => {
    mockConversion();
    throwOnExport(1);
    await exportWith({ kind: 'zip' }, { current: () => true });
    expect((await recorded()).receipts.map(receipt => receipt.outcome)).toEqual(['unconfirmed']);
  });

  it('preset 2 of 3 throws: the dropped ZIP records one unconfirmed receipt, nothing requested, no heads', async () => {
    const reached = countStoppedArchiveReceipts();
    mockConversion();
    throwOnExport(2);
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(downloads.names).toEqual([]);
    expect(await recorded()).toEqual({ receipts: [unconfirmedNothingSaved], heads: [] });
    expect(reached.calls()).toBe(1);
  });

  it('preset 1 of 3 throws: one unconfirmed receipt', async () => {
    mockConversion();
    throwOnExport(1);
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(await recorded()).toEqual({ receipts: [unconfirmedNothingSaved], heads: [] });
  });

  it('preset 2 fails before the hook runs (nothing of its own held): no receipt, as main', async () => {
    mockConversion();
    let calls = 0;
    await exportWith({ kind: 'zip' }, { current: () => true }, runs, run => async (...args) => {
      calls += 1;
      if (calls === 2) throw new Error('planning failed');
      return run(...args);
    });
    expect(await recorded()).toEqual({ receipts: [], heads: [] });
  });
});
