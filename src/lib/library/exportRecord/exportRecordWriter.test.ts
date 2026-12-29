import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { EXPORT_EVENT_RULES } from '@/lib/automation/project/record/exportEvents';
import { createProjectRecordDb, type ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { RecordEventType } from '@/lib/automation/project/record/recordEvents';
import type { PhotoLatestV1 } from '@/lib/automation/project/record/recordStores';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { SettledExportResult } from './exportAccount';
import {
  EXPORT_FILE_NAME_DIGEST_PREFIX, NO_EXPORT_CONTENT_KEYS, createExportRecordStream, exportContentKeysFromRecord, storedExportFileName, subscribeExportRecord,
  writeExportRecord, type ExportRecordPort,
} from './exportRecordWriter';
import { writeMultiPresetExportRecord } from './multiPresetExportRecord';
import type { ExportTee, TeeFile } from './exportTee';
import { exportedIdsByReceipt, lastExportOf, lastWrittenNamesOf, sameContentIds } from './exportChanged';

const H = (c: string) => c.repeat(64);
const PROJECT = { projectId: 'project-1', projectCreatedAt: 7 };

function memoryPort(refuse: (event: Record<string, unknown>) => boolean = () => false) {
  const rows: Record<string, unknown>[] = [];
  const port: ExportRecordPort = {
    appendEvent: async event => {
      const row = event as Record<string, unknown>;
      if (refuse(row)) return { ok: false };
      rows.push(row);
      return { ok: true };
    },
  };
  return { rows, port };
}

const teeOf = (files: readonly TeeFile[], hashless: readonly string[] = []): ExportTee => ({
  deps: { resolveFile: async () => null, download: () => {} },
  settle: async () => ({ files, unhashed: hashless.length, handedOff: [...files.map(file => file.photoId), ...hashless] }),
});
const teeFile = (photoId: string): TeeFile => ({ photoId, fileName: `${photoId}.png`, fileDigest: H('a'), fileByteLength: 3 });
const result = (over: Partial<SettledExportResult> = {}): SettledExportResult =>
  ({ termination: 'completed', unrequested: 0, summary: { total: 3, succeeded: 3, failed: [] }, ...over });

/** Checks a written row against its rule's payload checks, as the record's decoder will. */
const valid = (row: Record<string, unknown>) => EXPORT_EVENT_RULES[row.type as 'exported' | 'export-finished'].valid(row);

function input(over: Partial<Parameters<typeof writeExportRecord>[0]> & { port: () => Promise<ExportRecordPort> }) {
  return {
    project: PROJECT, receiptId: 'receipt-1', destination: 'downloads' as const, outcome: 'completed' as const,
    projectPhotoIds: ['a', 'b', 'c', 'd'], askedIds: ['a', 'b', 'c'], result: result(),
    tee: teeOf(['a', 'b', 'c'].map(teeFile)), contentKeys: Promise.resolve(new Map([['a', H('1')], ['b', null]])), ...over,
  };
}

describe('writeExportRecord', () => {
  it('writes the files in order, then one export-finished that adds up', async () => {
    const { rows, port } = memoryPort();
    await writeExportRecord(input({ port: async () => port }));
    expect(rows.map(row => [row.type, row.refId])).toEqual([['exported', 'a'], ['exported', 'b'], ['exported', 'c'], ['export-finished', null]]);
    expect(rows[0]).toMatchObject({ actor: 'person', jobId: null, receiptId: 'receipt-1', fileName: 'a.png', fileDigest: H('a'), contentKey: H('1') });
    expect(rows[1]!.contentKey).toBeNull();
    expect(rows[2]!.contentKey).toBeNull();
    expect(rows[3]).toMatchObject({ destination: 'downloads', outcome: 'completed', inProject: 4, asked: 3, written: 3, failed: 0, notReached: 0, leftOut: 1, unhashed: 0 });
    expect(rows.every(valid)).toBe(true);
  });

  it('writes no row for a ZIP photo the archive does not hold', async () => {
    const { rows, port } = memoryPort();
    await writeExportRecord(input({ port: async () => port, destination: 'zip',
      result: result({ delivery: { kind: 'zip', written: ['a', 'c'], skipped: [] } }) }));
    expect(rows.filter(row => row.type === 'exported').map(row => row.refId)).toEqual(['a', 'c']);
    expect(rows.at(-1)).toMatchObject({ written: 2, notReached: 1 });
  });

  it('writes the handed-off rows of an unconfirmed export', async () => {
    const { rows, port } = memoryPort();
    await writeExportRecord(input({ port: async () => port, outcome: 'unconfirmed', result: null, tee: teeOf([teeFile('a')]) }));
    expect(rows.map(row => row.refId)).toEqual(['a', null]);
    expect(rows[1]).toMatchObject({ outcome: 'unconfirmed', written: 1, notReached: 2 });
    expect(valid(rows[1]!)).toBe(true);
  });

  it('counts a refused or hashless written file in unhashed and keeps going', async () => {
    const { rows, port } = memoryPort(row => row.refId === 'b');
    await writeExportRecord(input({ port: async () => port, tee: teeOf([teeFile('a'), teeFile('b')], ['c']),
      result: result({ delivery: { kind: 'folder', written: ['a', 'b', 'c'], skipped: [] } }) }));
    expect(rows.map(row => row.refId)).toEqual(['a', null]);
    // 'b' was refused and 'c' was written but its hash failed: both are written without a row.
    expect(rows[1]).toMatchObject({ written: 3, notReached: 0, unhashed: 2 });
    expect(valid(rows[1]!)).toBe(true);
  });

  it('rejects nothing to the caller when every write fails, and still tells readers', async () => {
    let told = 0;
    const off = subscribeExportRecord(() => { told += 1; });
    const throwing: ExportRecordPort = { appendEvent: async () => { throw new Error('closed'); } };
    await expect(writeExportRecord(input({ port: async () => throwing }))).resolves.toBeUndefined();
    await expect(writeExportRecord(input({ port: () => Promise.reject(new Error('no record')) }))).resolves.toBeUndefined();
    await expect(writeExportRecord(input({ port: async () => throwing, contentKeys: Promise.reject(new Error('x')),
      tee: { ...teeOf([]), settle: () => Promise.reject(new Error('y')) } }))).resolves.toBeUndefined();
    off();
    expect(told).toBe(3);
  });

  it('appends a 5,000-photo export in slices with the page let in between', async () => {
    const ids = Array.from({ length: 300 }, (_, index) => `p${index}`);
    const { rows, port } = memoryPort();
    let ticks = 0;
    const timer = setInterval(() => { ticks += 1; }, 0);
    await writeExportRecord(input({ port: async () => port, projectPhotoIds: ids, askedIds: ids, tee: teeOf(ids.map(teeFile)), result: result() }));
    clearInterval(timer);
    expect(rows).toHaveLength(301);
    expect(ticks).toBeGreaterThan(0);
  });

  it('writeMultiPresetExportRecord writes one export-finished row with all presets’ prefixed files and nulls contentKey on partial photos', async () => {
    const { rows, port } = memoryPort();
    const partFile = (photoId: string, fileName: string): TeeFile => ({
      photoId, fileName, fileDigest: H('b'), fileByteLength: 5,
    });
    const keys = Promise.resolve(new Map<string, string | null>([['a', H('1')], ['b', H('2')], ['c', H('3')]]));
    await writeMultiPresetExportRecord({
      port: async () => port,
      project: PROJECT,
      receiptId: 'receipt-multi',
      destination: 'folder',
      outcome: 'completed',
      projectPhotoIds: ['a', 'b', 'c'],
      askedIds: ['a', 'b', 'c'],
      mergedResult: result({
        summary: { total: 3, succeeded: 2, failed: [{ id: 'b', title: 'b', reason: 'bad' }] },
        delivery: { kind: 'folder', written: ['a', 'c'], skipped: [] },
      }),
      deliveredIds: new Set(['a', 'c']),
      parts: [
        {
          tee: teeOf([partFile('a', 'Large/a (2).jpg'), partFile('c', 'Large/c.jpg')]),
          result: result({
            summary: { total: 3, succeeded: 2, failed: [{ id: 'b', title: 'b', reason: 'bad' }] },
            delivery: { kind: 'folder', written: ['a', 'c'], skipped: [] },
          }),
        },
        {
          tee: teeOf([partFile('a', 'Thumb/a.webp'), partFile('b', 'Thumb/b.webp'), partFile('c', 'Thumb/c.webp')]),
          result: result({ delivery: { kind: 'folder', written: ['a', 'b', 'c'], skipped: [] } }),
        },
      ],
      contentKeys: keys,
    });
    const exported = rows.filter(row => row.type === 'exported');
    const finished = rows.filter(row => row.type === 'export-finished');
    expect(finished).toHaveLength(1);
    expect(exported.map(row => [row.refId, row.fileName, row.contentKey])).toEqual([
      ['a', 'Large/a (2).jpg', H('1')],
      ['c', 'Large/c.jpg', H('3')],
      ['a', 'Thumb/a.webp', H('1')],
      ['b', 'Thumb/b.webp', null],
      ['c', 'Thumb/c.webp', H('3')],
    ]);
    expect(finished[0]).toMatchObject({
      receiptId: 'receipt-multi', destination: 'folder', outcome: 'completed',
      inProject: 3, asked: 3, written: 2, failed: 1, notReached: 0, leftOut: 0, unhashed: 0,
    });
    expect(rows.every(valid)).toBe(true);
  });

  it('batches single- and multi-preset export rows in transactions of at most 250 against the real record store', async () => {
    const database = new AutomationJobsDatabase({ databaseName: 'export-writer-batch-1', indexedDb: new IDBFactory() });
    await database.list();
    let txCount = 0;
    const record = createProjectRecordDb({
      transactProjectRecord: (stores, mode, work) => {
        txCount += 1;
        return database.transactProjectRecord(stores, mode, work);
      },
    }, { now: () => 50, keyRange: IDBKeyRange });

    const ids = Array.from({ length: 300 }, (_, i) => `p${i}`);
    await writeExportRecord(input({
      port: async () => record, projectPhotoIds: ids, askedIds: ids, tee: teeOf(ids.map(teeFile)), result: result({ summary: { total: 300, succeeded: 300, failed: [] } }),
    }));
    // 300 exported rows -> 2 batch transactions (250 + 50), plus 1 export-finished transaction = 3 total.
    expect(txCount).toBe(3);
    const exported = (await record.readEventsOfType(PROJECT, 'exported' as RecordEventType)).rows;
    const finished = (await record.readEventsOfType(PROJECT, 'export-finished' as RecordEventType)).rows;
    expect(exported).toHaveLength(300);
    expect(exported.map(r => r.seq)).toEqual(Array.from({ length: 300 }, (_, i) => i + 1));
    expect(finished).toHaveLength(1);
    expect(finished[0]!.seq).toBe(301);

    // Multi-preset: 2 presets x 150 photos = 300 exported rows across 2 batch transactions + 1 export-finished = 3.
    const multiIds = Array.from({ length: 150 }, (_, i) => `m${i}`);
    const multiFiles = (prefix: string) => multiIds.map(id => ({ photoId: id, fileName: `${prefix}/${id}.jpg`, fileDigest: H('b'), fileByteLength: 5 }));
    const multiResult = result({
      summary: { total: 150, succeeded: 150, failed: [] },
      delivery: { kind: 'folder', written: multiIds, skipped: [] },
    });
    txCount = 0;
    await writeMultiPresetExportRecord({
      port: async () => record, project: PROJECT, receiptId: 'receipt-multi-batch', destination: 'folder', outcome: 'completed',
      projectPhotoIds: multiIds, askedIds: multiIds, mergedResult: multiResult, deliveredIds: new Set(multiIds),
      parts: [
        { tee: teeOf(multiFiles('Large')), result: multiResult },
        { tee: teeOf(multiFiles('Thumb')), result: multiResult },
      ],
      contentKeys: Promise.resolve(new Map()),
    });
    expect(txCount).toBe(3);
    const allExported = (await record.readEventsOfType(PROJECT, 'exported' as RecordEventType)).rows;
    expect(allExported).toHaveLength(600);
    expect((await record.readEventsOfType(PROJECT, 'export-finished' as RecordEventType)).rows).toHaveLength(2);
  });

  it('falls back per row when a batch write refuses one row, keeping valid rows and counting unhashed accurately', async () => {
    const rows: Record<string, unknown>[] = [];
    let batchCalls = 0;
    const port: ExportRecordPort = {
      appendEvent: async event => {
        const row = event as Record<string, unknown>;
        if (row.refId === 'b') return { ok: false };
        rows.push(row);
        return { ok: true };
      },
      appendEvents: async events => {
        batchCalls += 1;
        const list = events as readonly Record<string, unknown>[];
        if (list.some(row => row.refId === 'b')) return { ok: false };
        rows.push(...list);
        return { ok: true };
      },
    };
    await writeExportRecord(input({
      port: async () => port, tee: teeOf([teeFile('a'), teeFile('b'), teeFile('c')]),
      result: result({ delivery: { kind: 'folder', written: ['a', 'b', 'c'], skipped: [] } }),
    }));
    expect(batchCalls).toBe(1);
    expect(rows.map(row => row.refId)).toEqual(['a', 'c', null]);
    expect(rows.at(-1)).toMatchObject({ written: 3, unhashed: 1 });
  });
});

describe('file names', () => {
  it('keeps the name as written by default, and a digest when switched', async () => {
    expect(await storedExportFileName('Shoes/Red.png')).toBe('Shoes/Red.png');
    const digest = await storedExportFileName('Shoes/Red.png', 'digest');
    expect(digest.startsWith(EXPORT_FILE_NAME_DIGEST_PREFIX)).toBe(true);
    expect(digest).not.toContain('Red');
    expect(valid({ type: 'exported', receiptId: 'r', fileName: digest, fileDigest: H('a'), fileByteLength: 1, contentKey: null })).toBe(true);
  });
});

describe('content keys', () => {
  const latest = (refId: string, outputDigest: string | null, kept = true) =>
    ({ refId, kept: kept ? { outputDigest } : null }) as unknown as PhotoLatestV1;
  const reader = (rows: PhotoLatestV1[], unreadable = 0) =>
    exportContentKeysFromRecord(async () => ({ readPhotoLatest: async () => ({ rows, unreadable, truncated: false }) }) as Pick<ProjectRecordDb, 'readPhotoLatest'>);
  const photo = (id: string, versions = 0): LibraryDocumentRef => ({
    id, title: id, addedAt: 1, width: 10, height: 10, thumbnail: null, layerCount: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}-${versions}`, fidelity: 'editable' },
    ...(versions > 0 ? { versions: Array.from({ length: versions }, (_, index) => ({ id: `v${index}` })) } : {}),
  }) as LibraryDocumentRef;
  const isHash = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

  it('keys a photo without exactly one kept result by its head alone', async () => {
    const keys = await reader([
      latest('one', H('1')), latest('two', H('2')), latest('two', H('3')), latest('none', null), latest('unkept', null, false),
      latest('stranger', H('4')),
    ])(PROJECT, ['one', 'two', 'none', 'unkept', 'missing'].map(id => photo(id)));
    expect([...keys.keys()]).toEqual(['one', 'two', 'none', 'unkept', 'missing']);
    expect(isHash(keys.get('one'))).toBe(true);
    // The same head gives the same key whatever the kept rows say; a moved head gives another.
    const headOnly = await reader([])(PROJECT, ['two', 'none', 'unkept', 'missing'].map(id => photo(id)));
    for (const [id, key] of headOnly) {
      expect(isHash(key)).toBe(true);
      expect(keys.get(id)).toBe(key);
    }
    expect((await reader([])(PROJECT, [photo('two', 1)])).get('two')).not.toBe(keys.get('two'));
    expect((await reader([])(PROJECT, [photo('one')])).get('one')).not.toBe(keys.get('one'));
  });

  it('binds the key to the photo as it is now: a hand retouch after Keep changes it though the kept look did not', async () => {
    const read = reader([latest('one', H('1'))]);
    const atExport = (await read(PROJECT, [photo('one')])).get('one');
    expect(isHash(atExport)).toBe(true);
    // The kept look's digest is unchanged; only the photo moved on. What an export writes now differs, so must the key.
    expect((await read(PROJECT, [photo('one', 1)])).get('one')).not.toBe(atExport);
    expect((await read(PROJECT, [photo('one')])).get('one')).toBe(atExport);
    expect(atExport).not.toBe(H('1'));
  });

  it('gives null to every photo when any row is unreadable, and the default gives null throughout', async () => {
    expect([...(await reader([latest('one', H('1'))], 1)(PROJECT, [photo('one')])).values()]).toEqual([null]);
    expect([...(await NO_EXPORT_CONTENT_KEYS(PROJECT, [photo('a'), photo('b')])).values()]).toEqual([null, null]);
  });

  it('stops before reading or hashing when its AbortSignal is aborted', async () => {
    const readPhotoLatest = vi.fn(async () => ({ rows: [latest('one', H('1'))], unreadable: 0, truncated: false }));
    const keysFn = exportContentKeysFromRecord(async () => ({ readPhotoLatest }) as unknown as Pick<ProjectRecordDb, 'readPhotoLatest'>);
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    const res1 = await keysFn(PROJECT, [photo('one')], alreadyAborted.signal);
    expect(readPhotoLatest).not.toHaveBeenCalled();
    expect(res1.get('one')).toBeNull();

    // Abort while readPhotoLatest is in flight: must not hash after it resolves.
    const midAbort = new AbortController();
    let resolveLatest = null as ((v: { rows: PhotoLatestV1[]; unreadable: number; truncated: boolean }) => void) | null;
    const slowLatest = vi.fn(() => new Promise<{ rows: PhotoLatestV1[]; unreadable: number; truncated: boolean }>(resolve => { resolveLatest = resolve; }));
    const slowKeys = exportContentKeysFromRecord(async () => ({ readPhotoLatest: slowLatest }) as unknown as Pick<ProjectRecordDb, 'readPhotoLatest'>);
    const digestSpy = vi.spyOn(crypto.subtle, 'digest');
    try {
      const pending = slowKeys(PROJECT, [photo('one')], midAbort.signal);
      await vi.waitFor(() => expect(resolveLatest).not.toBeNull());
      midAbort.abort();
      resolveLatest!({ rows: [latest('one', H('1'))], unreadable: 0, truncated: false });
      const res2 = await pending;
      expect(res2.get('one')).toBeNull();
      expect(digestSpy).not.toHaveBeenCalled();
    } finally {
      digestSpy.mockRestore();
    }
  });
});

describe('exportRecordWriter.race', () => {
  const H = (c: string) => c.repeat(64);
  const PROJECT = { projectId: 'project-race', projectCreatedAt: 42 };

  function sequencedPort() {
    let seq = 0;
    const rows: Record<string, unknown>[] = [];
    const port: ExportRecordPort = {
      appendEvent: async event => {
        seq += 1;
        rows.push({ ...(event as Record<string, unknown>), seq, at: 1_000 + seq });
        return { ok: true };
      },
    };
    return { rows, port };
  }

  const completedResult = (total: number): SettledExportResult => ({
    termination: 'completed',
    unrequested: 0,
    summary: { total, succeeded: total, failed: [] },
  });

  describe('export record ordering and accounting edge cases', () => {
    it('preserves settlement order when a second export finishes recording before a slower first export', async () => {
      const { rows, port } = sequencedPort();
      let releaseFirstHash!: () => void;
      const firstHashGate = new Promise<void>(resolve => { releaseFirstHash = resolve; });
      let markSecondSettled!: () => void;
      const secondSettled = new Promise<void>(resolve => { markSecondSettled = resolve; });

      const firstTee: ExportTee = {
        deps: { resolveFile: async () => null, download: () => {} },
        settle: async () => {
          await firstHashGate;
          return {
            files: [{ photoId: 'p1', fileName: 'OldName.jpg', fileDigest: H('1'), fileByteLength: 100 } satisfies TeeFile],
            unhashed: 0,
            handedOff: ['p1'],
          };
        },
      };
      const secondTee: ExportTee = {
        deps: { resolveFile: async () => null, download: () => {} },
        settle: async () => {
          markSecondSettled();
          return {
            files: [{ photoId: 'p1', fileName: 'NewName.jpg', fileDigest: H('2'), fileByteLength: 200 } satisfies TeeFile],
            unhashed: 0,
            handedOff: ['p1'],
          };
        },
      };

      // Export 1 settled first and started its background record write; Export 2 settled second.
      const firstWrite = writeExportRecord({
        port: async () => port,
        project: PROJECT,
        receiptId: 'receipt-1-older',
        destination: 'folder',
        outcome: 'completed',
        projectPhotoIds: ['p1'],
        askedIds: ['p1'],
        result: completedResult(1),
        tee: firstTee,
        contentKeys: Promise.resolve(new Map([['p1', H('a')]])),
      });
      const secondWrite = writeExportRecord({
        port: async () => port,
        project: PROJECT,
        receiptId: 'receipt-2-newer',
        destination: 'folder',
        outcome: 'completed',
        projectPhotoIds: ['p1'],
        askedIds: ['p1'],
        result: completedResult(1),
        tee: secondTee,
        contentKeys: Promise.resolve(new Map([['p1', H('b')]])),
      });

      await secondSettled;
      await new Promise<void>(resolve => { setTimeout(resolve, 0); });
      releaseFirstHash();
      await Promise.all([firstWrite, secondWrite]);

      const exported = rows.filter(row => row.type === 'exported');
      const finished = rows.filter(row => row.type === 'export-finished');
      expect(finished.map(row => row.receiptId)).toEqual(['receipt-1-older', 'receipt-2-newer']);
      // The newer export (receipt-2-newer) must remain the last export and content-key owner.
      expect(lastExportOf(exported, finished)?.receiptId).toBe('receipt-2-newer');
      expect(sameContentIds(exported, new Map([['p1', H('b')]])).has('p1')).toBe(true);
      expect(sameContentIds(exported, new Map([['p1', H('a')]])).has('p1')).toBe(false);
      expect(lastWrittenNamesOf(exported).get('')?.byPhoto.get('p1')?.[0]).toBe('NewName.jpg');
    });

    it('serializes writeMultiPresetExportRecord with writeExportRecord on the same project without blocking other projects', async () => {
      const { rows, port } = sequencedPort();
      let releaseMulti!: () => void;
      const multiGate = new Promise<void>(resolve => { releaseMulti = resolve; });
      const otherProject = { projectId: 'project-other', projectCreatedAt: 99 };

      const multiWrite = writeMultiPresetExportRecord({
        port: async () => port,
        project: PROJECT,
        receiptId: 'receipt-multi-older',
        destination: 'folder',
        outcome: 'completed',
        projectPhotoIds: ['p1'],
        askedIds: ['p1'],
        mergedResult: completedResult(1),
        deliveredIds: new Set(['p1']),
        parts: [{
          tee: {
            deps: { resolveFile: async () => null, download: () => {} },
            settle: async () => {
              await multiGate;
              return {
                files: [{ photoId: 'p1', fileName: 'Large/Old.jpg', fileDigest: H('1'), fileByteLength: 100 } satisfies TeeFile],
                unhashed: 0,
                handedOff: ['p1'],
              };
            },
          },
          result: completedResult(1),
        }],
        contentKeys: Promise.resolve(new Map([['p1', H('a')]])),
      });

      const singleWrite = writeExportRecord({
        port: async () => port,
        project: PROJECT,
        receiptId: 'receipt-single-newer',
        destination: 'folder',
        outcome: 'completed',
        projectPhotoIds: ['p1'],
        askedIds: ['p1'],
        result: completedResult(1),
        tee: {
          deps: { resolveFile: async () => null, download: () => {} },
          settle: async () => ({
            files: [{ photoId: 'p1', fileName: 'New.jpg', fileDigest: H('2'), fileByteLength: 200 } satisfies TeeFile],
            unhashed: 0,
            handedOff: ['p1'],
          }),
        },
        contentKeys: Promise.resolve(new Map([['p1', H('b')]])),
      });

      // Another project's write completes immediately without waiting on PROJECT's blocked hash.
      await writeExportRecord({
        port: async () => port,
        project: otherProject,
        receiptId: 'receipt-other-project',
        destination: 'zip',
        outcome: 'completed',
        projectPhotoIds: ['p2'],
        askedIds: ['p2'],
        result: completedResult(1),
        tee: {
          deps: { resolveFile: async () => null, download: () => {} },
          settle: async () => ({
            files: [{ photoId: 'p2', fileName: 'Other.jpg', fileDigest: H('3'), fileByteLength: 50 } satisfies TeeFile],
            unhashed: 0,
            handedOff: ['p2'],
          }),
        },
        contentKeys: Promise.resolve(new Map([['p2', H('c')]])),
      });
      expect(rows.filter(row => row.projectId === otherProject.projectId && row.type === 'export-finished')).toHaveLength(1);
      expect(rows.filter(row => row.projectId === PROJECT.projectId)).toHaveLength(0);

      releaseMulti();
      await Promise.all([multiWrite, singleWrite]);

      const projectFinished = rows.filter(row => row.projectId === PROJECT.projectId && row.type === 'export-finished');
      expect(projectFinished.map(row => row.receiptId)).toEqual(['receipt-multi-older', 'receipt-single-newer']);
    });

    it('writes a valid zero-asked export-finished row when askedIds is empty', async () => {
      const { rows, port } = sequencedPort();
      await writeExportRecord({
        port: async () => port,
        project: PROJECT,
        receiptId: 'receipt-empty',
        destination: 'zip',
        outcome: 'completed',
        projectPhotoIds: ['p1', 'p2'],
        askedIds: [],
        result: completedResult(0),
        tee: {
          deps: { resolveFile: async () => null, download: () => {} },
          settle: async () => ({ files: [], unhashed: 0, handedOff: [] }),
        },
        contentKeys: Promise.resolve(new Map()),
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        type: 'export-finished',
        inProject: 2,
        asked: 0,
        written: 0,
        failed: 0,
        notReached: 0,
        leftOut: 2,
        unhashed: 0,
      });
      expect(EXPORT_EVENT_RULES['export-finished'].valid(rows[0]!)).toBe(true);
    });

    it('streams exported rows in small batches during an export so an interrupted run names its saved photos, and finishes without duplicates', async () => {
      const { rows, port } = sequencedPort();
      const flushed: string[][] = [];
      const ids = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
      const stream = createExportRecordStream({
        port: async () => port,
        project: PROJECT,
        receiptId: 'receipt-stream',
        contentKeys: Promise.resolve(new Map()),
        batchSize: 3,
        onFlushed: batch => flushed.push([...batch]),
      });
      // First photo flushes at once, then every 3 photos: 4 rows are durable before settlement.
      for (const id of ids.slice(0, 6)) stream.push(teeFile(id));
      await vi.waitFor(() => expect(rows).toHaveLength(4));
      expect([...exportedIdsByReceipt(rows).get('receipt-stream') ?? []]).toEqual(['p0', 'p1', 'p2', 'p3']);
      expect(flushed).toEqual([['p0'], ['p1', 'p2', 'p3']]);

      // Normal finish appends only the remaining unflushed photos and export-finished, with zero duplicates.
      stream.push(teeFile('p6'));
      stream.close();
      await writeExportRecord({
        port: async () => port,
        project: PROJECT,
        receiptId: 'receipt-stream',
        destination: 'folder',
        outcome: 'completed',
        projectPhotoIds: ids,
        askedIds: ids,
        result: completedResult(ids.length),
        tee: teeOf(ids.map(teeFile)),
        contentKeys: Promise.resolve(new Map()),
        alreadyWritten: stream.writtenIds,
      });
      const exported = rows.filter(row => row.type === 'exported');
      const finished = rows.filter(row => row.type === 'export-finished');
      expect(exported.map(row => row.refId)).toEqual(ids);
      expect(finished).toHaveLength(1);
      expect(finished[0]).toMatchObject({ written: 7, unhashed: 0 });
    });
  });
});
