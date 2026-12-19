// @vitest-environment jsdom
import { File as NodeFile } from 'node:buffer';

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const record = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('@/lib/automation/project/record/projectRecordHandle', () => ({ projectRecord: () => record.db }));

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { createProjectRecordDb, type ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { RecordEventType } from '@/lib/automation/project/record/recordEvents';
import { lastExportOf } from '@/lib/library/exportRecord/exportChanged';
import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportDestination } from '@/lib/library/batchExportSettings';
import { captureDeliveryHeads, readProjectDeliveryHeads, recordProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { projectExportReceiptStatus, readProjectExportActivity } from '@/lib/library/projectExportActivity';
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
let databases = 0;

async function recordRows(type: RecordEventType) {
  return (await (record.db as ProjectRecordDb).readEventsOfType(
    { projectId: project.id, projectCreatedAt: project.createdAt }, type,
  )).rows;
}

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

beforeEach(async () => {
  localStorage.clear();
  downloads.names = [];
  downloads.fail = false;
  disk.closeFails = false;
  opfs = memoryDirectory();
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => opfs.handle } });
  const database = new AutomationJobsDatabase({ databaseName: `zip-stop-record-${databases += 1}`, indexedDb: new IDBFactory() });
  await database.list();
  record.db = createProjectRecordDb(database, { now: () => 1_000, keyRange: IDBKeyRange });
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

  it('run to completion: emits one aggregate receipt and delivery record after the archive downloads', async () => {
    mockConversion();
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(downloads.names).toEqual(['Catalogue.zip']);
    const receipt = { projectId: project.id, projectCreatedAt: 7, total: 3, requested: 3, failed: 0, unrequested: 0,
      delivery: 'zip', outcome: 'completed', id: 'string', at: 'number' };
    expect(recorded()).toEqual({ receipts: [receipt], heads: ['p0', 'p1', 'p2'] });
    const [only] = readProjectExportActivity();
    expect(readProjectDeliveryHeads(project.id, project.createdAt)?.receiptId).toBe(only!.id);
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

describe('multi-preset folder and ZIP aggregate settlement, progress, and Show Files', () => {
  it('a stopped two-preset folder export holds per-preset writes, emits one stopped receipt, and marks no photo delivered', async () => {
    const hold = vi.spyOn(workflow, 'createProjectExportRecordHold');
    const folder = memoryDirectory();
    await exportWith({ kind: 'folder', directory: folder.handle }, stopAtSecondPreset(), runs);
    expect(recorded().heads).toEqual([]);
    expect(recorded().receipts.map(receipt => [receipt.delivery, receipt.outcome, receipt.requested, receipt.unrequested])).toEqual([
      ['folder', 'stopped', 0, 3],
    ]);
    expect(hold).toHaveBeenCalledTimes(1);
  });

  it('only multi-preset exports use the hold: once per multi-preset run, never for one preset', async () => {
    const hold = vi.spyOn(workflow, 'createProjectExportRecordHold');
    mockConversion();
    await exportWith({ kind: 'zip' }, { current: () => true });
    expect(hold).toHaveBeenCalledTimes(0);
    expect(recorded().receipts).toHaveLength(1);
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(hold).toHaveBeenCalledTimes(1);
    expect(recorded().receipts).toHaveLength(2);
  });

  it('a one-preset ZIP stopped part way records what it wrote, as main does', async () => {
    let stopped = false;
    mockConversion(count => { if (count === 2) stopped = true; });
    await exportWith({ kind: 'zip' }, { current: () => !stopped });
    expect(recorded().receipts.map(receipt => receipt.outcome)).toEqual(['stopped']);
  });

  it('preset 1 failing 1 photo while preset 2 succeeds leaves that photo undelivered, writes one partial receipt, and flags exportRun.problem', async () => {
    let seenP1 = 0;
    vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name) => {
      if (ref.id === 'p1' && ++seenP1 === 1) throw new Error('Could not decode');
      return { file: new NodeFile([`${ref.id}|${name}`], name) as unknown as File, width: 10, height: 20 };
    });
    const folder = memoryDirectory();
    const { outcome } = await exportWith({ kind: 'folder', directory: folder.handle }, { current: () => true }, runs);
    expect(outcome?.summary.failed.map(failure => failure.id)).toEqual(['p1']);
    expect(recorded().heads).toEqual(['p0', 'p2']);
    const receipts = readProjectExportActivity();
    expect(receipts).toHaveLength(1);
    expect(projectExportReceiptStatus(receipts[0]!)).toBe('partial');
    expect(receipts[0]).toMatchObject({ delivery: 'folder', outcome: 'completed', total: 3, requested: 2, failed: 1, unrequested: 0 });

    // Even though Preset 2's exportView finished with failed: 0, projectBandExportRun flags problem: true from selection.result.
    const bandRun = workflow.projectBandExportRun(
      {
        projectId: project.id, projectName: project.name, scope: 'Preset 2 of 2: Market', presetBatch: true,
        phase: 'completed', total: 3, processed: 3, requested: 3, failed: 0, unrequested: 0, current: null, delivery: 'folder',
      },
      {
        projectId: project.id,
        operation: { kind: 'export', scope: 'All photos' },
        outcomes: [
          { target: { id: 'p0', title: 'Photo 0', sourceKind: 'snapshot' }, status: 'written' },
          { target: { id: 'p1', title: 'Photo 1', sourceKind: 'snapshot' }, status: 'unconfirmed', reason: 'Could not decode' },
          { target: { id: 'p2', title: 'Photo 2', sourceKind: 'snapshot' }, status: 'written' },
        ],
        exportDelivery: 'folder',
      },
      true,
      true,
    );
    expect(bandRun?.problem).toBe(true);
    expect(bandRun?.canRetryRemaining).toBe(true);
    expect(bandRun?.label).toContain('1 photo to check');

    // Running label includes the preset scope ("Preset 2 of 3: Thumb · ...").
    const runningBand = workflow.projectBandExportRun(
      {
        projectId: project.id, projectName: project.name, scope: 'Preset 2 of 3: Thumb', presetBatch: true,
        phase: 'running', total: 500, processed: 120, requested: 120, failed: 0, unrequested: 380, current: null, delivery: 'folder', pace: null,
      },
      null,
      false,
      false,
    );
    expect(runningBand?.label).toMatch(/^Preset 2 of 3: Thumb · 120 of 500 photos/u);
  });

  it('a 3-preset folder or ZIP export writes 1 export-finished row with all 3 presets’ prefixed paths including keep-both renames', async () => {
    const threeRuns: PresetExportRun[] = ['Large', 'Thumb', 'Square'].map(name => ({
      presetId: name, presetName: name, folderName: name, settings: DEFAULT_BATCH_EXPORT_SETTINGS, names,
    }));
    mockConversion();
    const folder = memoryDirectory();
    // Seed an existing p0.png inside Large/ so keep-both renames it to p0 (2).png.
    const largeDir = await folder.handle.getDirectoryHandle('Large', { create: true });
    const existing = await largeDir.getFileHandle('p0.png', { create: true });
    const writable = await existing.createWritable!();
    await writable.write(new Uint8Array([1, 2, 3]));
    await writable.close();

    await exportWith({ kind: 'folder', directory: folder.handle }, { current: () => true }, threeRuns);
    await waitFor(async () => expect(await recordRows('export-finished')).toHaveLength(1));
    const folderFinished = await recordRows('export-finished');
    const folderExported = await recordRows('exported');
    const folderLast = lastExportOf(folderExported, folderFinished);
    expect(folderLast?.files.map(entry => entry.fileName)).toEqual([
      'Large/p0 (2).png', 'Large/p1.png', 'Large/p2.png',
      'Thumb/p0.png', 'Thumb/p1.png', 'Thumb/p2.png',
      'Square/p0.png', 'Square/p1.png', 'Square/p2.png',
    ]);

    // Same for a 3-preset ZIP export: 1 additional export-finished row listing all 9 files across all 3 folders.
    await exportWith({ kind: 'zip' }, { current: () => true }, threeRuns);
    await waitFor(async () => expect(await recordRows('export-finished')).toHaveLength(2));
    const zipLast = lastExportOf(await recordRows('exported'), await recordRows('export-finished'));
    expect(zipLast?.destination).toBe('zip');
    expect(zipLast?.files.map(entry => entry.fileName)).toEqual([
      'Large/p0.png', 'Large/p1.png', 'Large/p2.png',
      'Thumb/p0.png', 'Thumb/p1.png', 'Thumb/p2.png',
      'Square/p0.png', 'Square/p1.png', 'Square/p2.png',
    ]);
  });
});
