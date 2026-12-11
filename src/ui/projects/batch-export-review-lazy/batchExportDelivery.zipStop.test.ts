// @vitest-environment jsdom
import { File as NodeFile } from 'node:buffer';

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportDestination } from '@/lib/library/batchExportSettings';
import { captureDeliveryHeads, readProjectDeliveryHeads, recordProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { readProjectExportActivity } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import * as workflow from '@/ui/projects/useProjectBatchExportWorkflow';

import { runConfiguredBatchExport } from './batchExportDelivery';
import * as conversion from './convertBatchExportFile';
import type { PresetExportRun } from './exportPresetBatch';

const downloads = vi.hoisted(() => ({ names: [] as string[], fail: false }));
/** Every staged archive's close fails while set, as a full or lost disk does. */
const disk = { closeFails: false };
vi.mock('@/lib/export/encode', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/export/encode')>(),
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
const runs: PresetExportRun[] = ['Site', 'Market'].map(name => ({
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

async function exportWith(destination: BatchExportDestination, request: { current: () => boolean }, presetRuns?: readonly PresetExportRun[]) {
  const hook = setupHook();
  const summaries: string[] = [];
  let outcome = null as Awaited<ReturnType<typeof runConfiguredBatchExport>>;
  await act(async () => {
    outcome = await runConfiguredBatchExport({
      project, scope: 'All photos', refs: photos, names, settings: DEFAULT_BATCH_EXPORT_SETTINGS, destination,
      resolveDocumentFile: async () => null,
      runBatch: hook.result.current.run,
      request,
      ...(presetRuns ? { presetRuns, onPresetsSettled: (line: string) => summaries.push(line) } : {}),
    });
  });
  return { outcome, summaries };
}

/** What the two stores hold, with timestamps and random ids reduced to their shape. */
function recorded() {
  const receipts = readProjectExportActivity().map(({ id, at, ...rest }) => ({ ...rest, id: typeof id, at: typeof at }));
  const ledger = readProjectDeliveryHeads(project.id, project.createdAt);
  return { receipts, heads: ledger ? Object.keys(ledger.heads).sort() : [] };
}

/** Stops the export when the second preset converts its first photo (photo 4 of 6). */
function stopAtSecondPreset() {
  let stopped = false;
  mockConversion(count => { if (count === photos.length + 1) stopped = true; });
  return { current: () => !stopped };
}

beforeEach(() => {
  localStorage.clear();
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

describe('a several-preset ZIP export records only what the saved archive holds', () => {
  it('stopped after preset 1 converted and before the archive saved: one stopped receipt, no delivered photo', async () => {
    const { outcome } = await exportWith({ kind: 'zip' }, stopAtSecondPreset(), runs);
    expect(outcome?.termination).toBe('stopped');
    expect(downloads.names).toEqual([]);
    // No preset's own receipt is kept; one stopped receipt says the export was tried and nothing was requested.
    const stopped = { projectId: project.id, projectCreatedAt: 7, total: 3, requested: 0, failed: 0, unrequested: 3,
      delivery: 'zip', outcome: 'stopped', id: 'string', at: 'number' };
    expect(recorded()).toEqual({ receipts: [stopped], heads: [] });
  });

  it('a ZIP that fails to save records nothing', async () => {
    mockConversion();
    disk.closeFails = true;
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(downloads.names).toEqual([]);
    expect(recorded()).toEqual({ receipts: [], heads: [] });
    disk.closeFails = false;
    downloads.fail = true;
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(recorded()).toEqual({ receipts: [], heads: [] });
  });

  it('run to completion: both presets recorded exactly as each export settles, after the archive downloads', async () => {
    mockConversion();
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(downloads.names).toEqual(['Catalogue.zip']);
    const receipt = { projectId: project.id, projectCreatedAt: 7, total: 3, requested: 3, failed: 0, unrequested: 0,
      delivery: 'zip', outcome: 'completed', id: 'string', at: 'number' };
    expect(recorded()).toEqual({ receipts: [receipt, receipt], heads: ['p0', 'p1', 'p2'] });
    const [newest, older] = readProjectExportActivity();
    expect(newest.id).not.toBe(older.id);
    // The ledger names the last preset's receipt, as two settled exports in a row always have.
    expect(readProjectDeliveryHeads(project.id, project.createdAt)?.receiptId).toBe(newest.id);
    expect(newest.at).toBeGreaterThanOrEqual(older.at);
  });

  it('a stopped ZIP leaves an earlier delivery record (as main writes it) reading unchanged', async () => {
    const earlier = { projectId: project.id, projectCreatedAt: project.createdAt, receiptId: 'receipt-earlier', at: 5,
      heads: captureDeliveryHeads(photos.slice(0, 1)), delivered: ['p0'] };
    expect(recordProjectDeliveryHeads(earlier)).toBe(true);
    const before = readProjectDeliveryHeads(project.id, project.createdAt);
    await exportWith({ kind: 'zip' }, stopAtSecondPreset(), runs);
    expect(readProjectDeliveryHeads(project.id, project.createdAt)).toEqual(before);
    expect(before?.receiptId).toBe('receipt-earlier');
  });
});

describe('other destinations and one preset keep recording per export', () => {
  it('a stopped two-preset folder export records preset 1 and the stopped preset 2, and never holds', async () => {
    const hold = vi.spyOn(workflow, 'createProjectExportRecordHold');
    const folder = memoryDirectory();
    await exportWith({ kind: 'folder', directory: folder.handle }, stopAtSecondPreset(), runs);
    expect(recorded().heads).toEqual(['p0', 'p1', 'p2']);
    expect(recorded().receipts.map(receipt => [receipt.delivery, receipt.outcome, receipt.requested])).toEqual([
      ['folder', 'stopped', 0], ['folder', 'completed', 3],
    ]);
    expect(hold).toHaveBeenCalledTimes(0);
  });

  it('only a several-preset ZIP reaches the hold: once per export, never for one preset', async () => {
    const hold = vi.spyOn(workflow, 'createProjectExportRecordHold');
    mockConversion();
    await exportWith({ kind: 'zip' }, { current: () => true });
    expect(hold).toHaveBeenCalledTimes(0);
    expect(recorded().receipts).toHaveLength(1);
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(hold).toHaveBeenCalledTimes(1);
    expect(recorded().receipts).toHaveLength(3);
  });

  it('a one-preset ZIP stopped part way records what it wrote, as main does', async () => {
    let stopped = false;
    mockConversion(count => { if (count === 2) stopped = true; });
    await exportWith({ kind: 'zip' }, { current: () => !stopped });
    expect(recorded().receipts.map(receipt => receipt.outcome)).toEqual(['stopped']);
  });
});
