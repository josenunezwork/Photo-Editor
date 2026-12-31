// @vitest-environment jsdom
import { forgetProjectRowsForTests } from '@/lib/library/projectRows';
import { File as NodeFile } from 'node:buffer';

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const record = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('@/lib/automation/project/record/projectRecordHandle', () => ({ projectRecord: () => record.db }));

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { createProjectRecordDb, type ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { RecordEventType, RecordEventV1 } from '@/lib/automation/project/record/recordEvents';
import * as batchExport from '@/lib/library/batchExport';
import { lastExportOf, sameContentIds } from '@/lib/library/exportRecord/exportChanged';
import { exportContentKeysFromRecord } from '@/lib/library/exportRecord/exportRecordWriter';
import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportDestination } from '@/lib/library/batchExportSettings';
import { captureDeliveryHeads, loadProjectDeliveryHeads, recordProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { projectExportReceiptStatus, readProjectExportActivity } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import * as exportRecords from '@/ui/projects/projectBatchExportRecords';
import * as workflow from '@/ui/projects/useProjectBatchExportWorkflow';

import { runConfiguredBatchExport } from './batchExportDelivery';
import * as conversion from './convertBatchExportFile';
import type { PresetExportRun } from './exportPresetBatch';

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

async function recordRows<T extends RecordEventType>(type: T): Promise<readonly Extract<RecordEventV1, { readonly type: T }>[]> {
  return (await (record.db as ProjectRecordDb).readEventsOfType(
    { projectId: project.id, projectCreatedAt: project.createdAt }, type,
  )).rows as readonly Extract<RecordEventV1, { readonly type: T }>[];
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
async function recorded() {
  const receipts = readProjectExportActivity().map(({ id, at, ...rest }) => ({ ...rest, id: typeof id, at: typeof at }));
  const ledger = await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt });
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
  vi.stubGlobal('indexedDB', new IDBFactory());
  forgetProjectRowsForTests();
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
    expect(await recorded()).toEqual({ receipts: [stopped], heads: [] });
  });

  it('a ZIP that fails to save records nothing', async () => {
    mockConversion();
    disk.closeFails = true;
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(downloads.names).toEqual([]);
    expect(await recorded()).toEqual({ receipts: [], heads: [] });
    disk.closeFails = false;
    downloads.fail = true;
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(await recorded()).toEqual({ receipts: [], heads: [] });
  });

  it('run to completion: emits one aggregate receipt and delivery record after the archive downloads', async () => {
    mockConversion();
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(downloads.names).toEqual(['Catalogue.zip']);
    const receipt = { projectId: project.id, projectCreatedAt: 7, total: 3, requested: 3, failed: 0, unrequested: 0,
      delivery: 'zip', outcome: 'completed', id: 'string', at: 'number' };
    expect(await recorded()).toEqual({ receipts: [receipt], heads: ['p0', 'p1', 'p2'] });
    const [only] = readProjectExportActivity();
    expect((await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt }))?.receiptId).toBe(only!.id);
  });

  it('a stopped ZIP leaves an earlier delivery record (as main writes it) reading unchanged', async () => {
    const earlier = { projectId: project.id, projectCreatedAt: project.createdAt, receiptId: 'receipt-earlier', at: 5,
      heads: captureDeliveryHeads(photos.slice(0, 1)), delivered: ['p0'] };
    expect(await recordProjectDeliveryHeads(earlier)).toBe(true);
    const before = await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt });
    await exportWith({ kind: 'zip' }, stopAtSecondPreset(), runs);
    expect(await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt })).toEqual(before);
    expect(before?.receiptId).toBe('receipt-earlier');
  });
});

describe('multi-preset folder and ZIP aggregate settlement, progress, and Show Files', () => {
  it('a stopped two-preset folder export holds per-preset writes, emits one stopped receipt, and marks no photo delivered', async () => {
    const hold = vi.spyOn(exportRecords, 'createProjectExportRecordHold');
    const folder = memoryDirectory();
    await exportWith({ kind: 'folder', directory: folder.handle }, stopAtSecondPreset(), runs);
    expect((await recorded()).heads).toEqual([]);
    expect((await recorded()).receipts.map(receipt => [receipt.delivery, receipt.outcome, receipt.requested, receipt.unrequested])).toEqual([
      ['folder', 'stopped', 0, 3],
    ]);
    expect(hold).toHaveBeenCalledTimes(1);
  });

  it('only multi-preset exports use the hold: once per multi-preset run, never for one preset', async () => {
    const hold = vi.spyOn(exportRecords, 'createProjectExportRecordHold');
    mockConversion();
    await exportWith({ kind: 'zip' }, { current: () => true });
    expect(hold).toHaveBeenCalledTimes(0);
    expect((await recorded()).receipts).toHaveLength(1);
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    expect(hold).toHaveBeenCalledTimes(1);
    expect((await recorded()).receipts).toHaveLength(2);
  });

  it('a one-preset ZIP stopped part way records what it wrote, as main does', async () => {
    let stopped = false;
    mockConversion(count => { if (count === 2) stopped = true; });
    await exportWith({ kind: 'zip' }, { current: () => !stopped });
    expect((await recorded()).receipts.map(receipt => receipt.outcome)).toEqual(['stopped']);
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
    expect((await recorded()).heads).toEqual(['p0', 'p2']);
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
    expect(bandRun?.label).toContain('2 photos exported · 1 not exported');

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

  /** Seeds kept-look digests on the fake record db so contentKey and sameContentIds exercise the real hashing path. */
  async function seedKeptDigests() {
    const db = record.db as ProjectRecordDb;
    const latest = {
      unreadable: 0,
      truncated: false,
      rows: photos.map((ref, index) => ({
        refId: ref.id,
        kept: { outputDigest: (index + 1).toString(16).padStart(64, '0') },
      })),
    };
    record.db = { ...db, readPhotoLatest: async () => latest };
    return exportContentKeysFromRecord(async () => record.db as ProjectRecordDb)(
      { projectId: project.id, projectCreatedAt: project.createdAt },
      photos,
    );
  }

  it.each(['folder', 'zip'] as const)(
    'preset 2 failing a photo that preset 1 wrote (%s) marks that photo undelivered with null contentKey and keeps it changed',
    async kind => {
      const nowKeys = await seedKeptDigests();
      let seenP1 = 0;
      vi.spyOn(conversion, 'exportConfiguredProjectPhotoDetailed').mockImplementation(async (ref, name) => {
        if (ref.id === 'p1' && ++seenP1 === 2) throw new Error('Could not encode');
        return { file: new NodeFile([`${ref.id}|${name}`], name) as unknown as File, width: 10, height: 20 };
      });
      const destination: BatchExportDestination = kind === 'folder'
        ? { kind: 'folder', directory: memoryDirectory().handle }
        : { kind: 'zip' };
      const { outcome } = await exportWith(destination, { current: () => true }, runs);
      expect(outcome?.summary.failed.map(failure => failure.id)).toEqual(['p1']);
      expect((await recorded()).heads).toEqual(['p0', 'p2']);
      const receipts = readProjectExportActivity();
      expect(receipts).toHaveLength(1);
      expect(projectExportReceiptStatus(receipts[0]!)).toBe('partial');
      expect(receipts[0]).toMatchObject({ delivery: kind, outcome: 'completed', total: 3, requested: 2, failed: 1, unrequested: 0 });

      await waitFor(async () => expect(await recordRows('export-finished')).toHaveLength(1));
      const finished = await recordRows('export-finished');
      const exported = await recordRows('exported');
      expect(finished[0]).toMatchObject({
        destination: kind, outcome: 'completed', inProject: 3, asked: 3, written: 2, failed: 1, notReached: 0,
      });
      // Preset 1 wrote Site/p1.png, but Preset 2 failed p1, so Site/p1.png records contentKey: null.
      const p1Rows = exported.filter(row => row.refId === 'p1');
      expect(p1Rows.map(row => [row.fileName, row.contentKey])).toEqual([['Site/p1.png', null]]);
      expect([...sameContentIds(exported, nowKeys)].sort()).toEqual(['p0', 'p2']);
    },
  );

  it('conflictPolicy skip in preset 1 leaves the skipped photo undelivered across sizes with null contentKey', async () => {
    const nowKeys = await seedKeptDigests();
    mockConversion();
    const folder = memoryDirectory();
    const siteDir = await folder.handle.getDirectoryHandle('Site', { create: true });
    const existing = await siteDir.getFileHandle('p1.png', { create: true });
    const writable = await existing.createWritable!();
    await writable.write(new Uint8Array([9, 8, 7]));
    await writable.close();

    const skipRuns: PresetExportRun[] = runs.map(run => ({
      ...run,
      settings: { ...run.settings, conflictPolicy: 'skip' },
    }));
    await exportWith({ kind: 'folder', directory: folder.handle }, { current: () => true }, skipRuns);
    expect((await recorded()).heads).toEqual(['p0', 'p2']);
    await waitFor(async () => expect(await recordRows('export-finished')).toHaveLength(1));
    const exported = await recordRows('exported');
    expect((await recordRows('export-finished'))[0]).toMatchObject({
      destination: 'folder', outcome: 'completed', written: 2, failed: 1, notReached: 0,
    });
    // Market wrote p1.png, Site skipped it: p1 keeps null contentKey and stays out of sameContentIds.
    expect(exported.filter(row => row.refId === 'p1').map(row => [row.fileName, row.contentKey])).toEqual([['Market/p1.png', null]]);
    expect([...sameContentIds(exported, nowKeys)].sort()).toEqual(['p0', 'p2']);
  });

  it('2-preset folder stopped mid-preset 2 marks only photos written in BOTH presets delivered, while 3-preset stopped mid-preset 2 marks none', async () => {
    const runFolderStoppingAfter = async (
      presetRuns: readonly PresetExportRun[],
      stopPresetFolder: string,
    ) => {
      const hook = setupHook();
      const folder = memoryDirectory();
      let reached!: () => void;
      const atStop = new Promise<void>(resolve => { reached = resolve; });
      let pressed!: () => void;
      const afterStop = new Promise<void>(resolve => { pressed = resolve; });
      const origGetDir = folder.handle.getDirectoryHandle.bind(folder.handle);
      folder.handle.getDirectoryHandle = async (dirName: string, opts?: FileSystemGetDirectoryOptions) => {
        const sub = await origGetDir(dirName, opts);
        if (dirName !== stopPresetFolder) return sub;
        const origGetFile = sub.getFileHandle.bind(sub);
        sub.getFileHandle = async (fileName: string, fileOpts?: FileSystemGetFileOptions) => {
          const handle = await origGetFile(fileName, fileOpts);
          if (fileName !== 'p0.png' || !fileOpts?.create) return handle;
          const origWritable = handle.createWritable!.bind(handle);
          return {
            ...handle,
            createWritable: async () => {
              const writer = await origWritable();
              return {
                ...writer,
                close: async () => {
                  await writer.close();
                  reached();
                  await afterStop;
                },
              };
            },
          };
        };
        return sub;
      };
      let running = null as ReturnType<typeof runConfiguredBatchExport> | null;
      await act(async () => {
        running = runConfiguredBatchExport({
          project, scope: 'All photos', refs: photos, names, settings: DEFAULT_BATCH_EXPORT_SETTINGS,
          destination: { kind: 'folder', directory: folder.handle },
          resolveDocumentFile: async () => null,
          runBatch: hook.result.current.run,
          request: { current: () => true },
          presetRuns,
        });
        await atStop;
      });
      expect(hook.result.current.view?.phase).toBe('running');
      act(() => { hook.result.current.stop(); });
      expect(hook.result.current.view?.phase).toBe('stopping');
      pressed();
      let settled = null as Awaited<ReturnType<typeof runConfiguredBatchExport>>;
      await act(async () => { settled = await running; });
      return settled;
    };

    const nowKeys = await seedKeptDigests();
    // 2 presets: Site writes p0,p1,p2; Market writes p0 to disk, then Stop is pressed before p1.
    mockConversion();
    const twoOutcome = await runFolderStoppingAfter(runs, 'Market');
    expect(twoOutcome?.delivery?.written).toEqual(['p0']);
    expect(twoOutcome?.summary.succeeded).toBe(1);
    expect((await recorded()).heads).toEqual(['p0']);
    expect((await recorded()).receipts[0]).toMatchObject({ delivery: 'folder', outcome: 'stopped', requested: 1, failed: 0, unrequested: 2 });
    await waitFor(async () => expect(await recordRows('export-finished')).toHaveLength(1));
    const twoFinished = await recordRows('export-finished');
    const twoExported = await recordRows('exported');
    expect(twoFinished[0]).toMatchObject({ destination: 'folder', outcome: 'stopped', written: 1, failed: 0, notReached: 2 });
    expect(twoExported.map(row => [row.fileName, row.contentKey !== null])).toEqual([
      ['Site/p0.png', true],
      ['Site/p1.png', false],
      ['Site/p2.png', false],
      ['Market/p0.png', true],
    ]);
    expect([...sameContentIds(twoExported, nowKeys)]).toEqual(['p0']);

    // Reset stores for 3 presets: Large writes p0,p1,p2; Thumb writes p0 to disk then Stop is pressed; Square never runs.
    localStorage.clear();
    vi.stubGlobal('indexedDB', new IDBFactory());
    forgetProjectRowsForTests();
    const database = new AutomationJobsDatabase({ databaseName: `zip-stop-record-${databases += 1}`, indexedDb: new IDBFactory() });
    await database.list();
    record.db = createProjectRecordDb(database, { now: () => 1_000, keyRange: IDBKeyRange });
    const freshKeys = await seedKeptDigests();

    const threeRuns: PresetExportRun[] = ['Large', 'Thumb', 'Square'].map(name => ({
      presetId: name, presetName: name, folderName: name, settings: DEFAULT_BATCH_EXPORT_SETTINGS, names,
    }));
    const threeOutcome = await runFolderStoppingAfter(threeRuns, 'Thumb');
    expect(threeOutcome?.delivery?.written).toEqual([]);
    expect(threeOutcome?.summary.succeeded).toBe(0);
    expect((await recorded()).heads).toEqual([]);
    expect((await recorded()).receipts[0]).toMatchObject({ delivery: 'folder', outcome: 'stopped', requested: 0, failed: 0, unrequested: 3 });
    await waitFor(async () => expect(await recordRows('export-finished')).toHaveLength(1));
    const threeFinished = await recordRows('export-finished');
    const threeExported = await recordRows('exported');
    expect(threeFinished[0]).toMatchObject({ destination: 'folder', outcome: 'stopped', written: 0, failed: 0, notReached: 3 });
    expect(threeExported.map(row => [row.fileName, row.contentKey])).toEqual([
      ['Large/p0.png', null],
      ['Large/p1.png', null],
      ['Large/p2.png', null],
      ['Thumb/p0.png', null],
    ]);
    expect([...sameContentIds(threeExported, freshKeys)]).toEqual([]);
  });

  it('a stopped or failed-to-save multi-preset ZIP appends no ProjectRecordDb rows and preserves the prior lastExportOf', async () => {
    mockConversion();
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    await waitFor(async () => expect(await recordRows('export-finished')).toHaveLength(1));
    const prior = lastExportOf(await recordRows('exported'), await recordRows('export-finished'));
    expect(prior?.files).toHaveLength(6);

    // Stopped multi-preset ZIP adds no export-finished or exported rows.
    await exportWith({ kind: 'zip' }, stopAtSecondPreset(), runs);
    // Failed-to-save multi-preset ZIP also adds no export-finished or exported rows.
    mockConversion();
    disk.closeFails = true;
    await exportWith({ kind: 'zip' }, { current: () => true }, runs);
    disk.closeFails = false;
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(await recordRows('export-finished')).toHaveLength(1);
    expect(await recordRows('exported')).toHaveLength(6);
    expect(lastExportOf(await recordRows('exported'), await recordRows('export-finished'))).toEqual(prior);
  });

  it('a multi-preset folder export where preset 2 throws (unconfirmed) marks no photo delivered and writes null contentKeys', async () => {
    const nowKeys = await seedKeptDigests();
    mockConversion();
    const real = batchExport.runControlledProjectExport;
    let calls = 0;
    vi.spyOn(batchExport, 'runControlledProjectExport').mockImplementation(async (...args) => {
      calls += 1;
      if (calls === 2) throw new Error('export lost');
      return real(...args);
    });
    const folder = memoryDirectory();
    const { outcome } = await exportWith({ kind: 'folder', directory: folder.handle }, { current: () => true }, runs);
    expect(outcome?.termination).toBe('stopped');
    expect(outcome?.summary.succeeded).toBe(0);
    expect(outcome?.delivery?.written).toEqual([]);
    expect((await recorded()).heads).toEqual([]);
    expect((await recorded()).receipts[0]).toMatchObject({ delivery: 'folder', outcome: 'unconfirmed', requested: 0, unrequested: 3 });
    await waitFor(async () => expect(await recordRows('export-finished')).toHaveLength(1));
    const exported = await recordRows('exported');
    expect((await recordRows('export-finished'))[0]).toMatchObject({
      destination: 'folder', outcome: 'unconfirmed', written: 0, notReached: 3,
    });
    expect(exported.map(row => [row.fileName, row.contentKey])).toEqual([
      ['Site/p0.png', null],
      ['Site/p1.png', null],
      ['Site/p2.png', null],
    ]);
    expect([...sameContentIds(exported, nowKeys)]).toEqual([]);
  });

  it('single-preset stopped folder records written photos in ProjectRecordDb, while single-preset stopped ZIP records 0 written files', async () => {
    const nowKeys = await seedKeptDigests();
    let stoppedFolder = false;
    mockConversion(count => { if (count === 2) stoppedFolder = true; });
    const folder = memoryDirectory();
    await exportWith({ kind: 'folder', directory: folder.handle }, { current: () => !stoppedFolder });
    expect((await recorded()).heads).toEqual(['p0']);
    await waitFor(async () => expect(await recordRows('export-finished')).toHaveLength(1));
    expect((await recordRows('export-finished'))[0]).toMatchObject({ destination: 'folder', outcome: 'stopped', written: 1, notReached: 2 });
    const folderExported = await recordRows('exported');
    expect(folderExported.map(row => row.refId)).toEqual(['p0']);
    expect([...sameContentIds(folderExported, nowKeys)]).toEqual(['p0']);

    let stoppedZip = false;
    mockConversion(count => { if (count === 2) stoppedZip = true; });
    await exportWith({ kind: 'zip' }, { current: () => !stoppedZip });
    // Stopped single-preset ZIP does not overwrite earlier delivery heads and writes 0 exported rows.
    expect((await recorded()).heads).toEqual(['p0']);
    await waitFor(async () => expect(await recordRows('export-finished')).toHaveLength(2));
    const finished = await recordRows('export-finished');
    expect(finished[1]).toMatchObject({ destination: 'zip', outcome: 'stopped', written: 0, notReached: 3 });
    const zipRows = (await recordRows('exported')).filter(row => row.receiptId === finished[1]!.receiptId);
    expect(zipRows).toEqual([]);
  });

  it.each([['one preset', undefined], ['two presets', runs]] as const)('names the picked folder in the result and stores the name nowhere: %s', async (_name, presetRuns) => {
    mockConversion();
    const folder = memoryDirectory();
    Object.defineProperty(folder.handle, 'name', { value: 'Autumn-Drop-Folder' });
    const { outcome } = await exportWith({ kind: 'folder', directory: folder.handle }, { current: () => true }, presetRuns);
    expect(outcome?.folderName).toBe('Autumn-Drop-Folder');
    await waitFor(async () => expect(await recordRows('export-finished')).toHaveLength(1));
    const stored = JSON.stringify([{ ...localStorage }, readProjectExportActivity(), await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt }), await recordRows('export-finished'), await recordRows('exported')]);
    expect(stored).toContain('p0');
    expect(stored).not.toContain('Autumn-Drop-Folder');
  });
});
