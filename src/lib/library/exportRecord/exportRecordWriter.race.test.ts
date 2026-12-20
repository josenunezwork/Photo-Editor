import { describe, expect, it } from 'vitest';

import { EXPORT_EVENT_RULES } from '@/lib/automation/project/record/exportEvents';
import { exportAccount, type SettledExportResult } from './exportAccount';
import { lastExportOf, lastWrittenNamesOf, sameContentIds } from './exportChanged';
import { writeExportRecord, type ExportRecordPort } from './exportRecordWriter';
import type { ExportTee, TeeFile } from './exportTee';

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
  // Product defect: exportRecordWriter.ts:72-120 has no per-project write serialization queue, and
  // useProjectBatchExportWorkflow.ts:331,436 calls writeExportRecord fire-and-forget while immediately
  // allowing a second export. When Export 1 settles hashing slower than Export 2, Export 1 appends AFTER
  // Export 2 with higher seq numbers and overwrites Export 2 as "last export", content baseline, and owner.
  it.fails('preserves settlement order when a second export finishes recording before a slower first export', async () => {
    const { rows, port } = sequencedPort();
    let releaseFirstHash!: () => void;
    const firstHashGate = new Promise<void>(resolve => { releaseFirstHash = resolve; });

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
      settle: async () => ({
        files: [{ photoId: 'p1', fileName: 'NewName.jpg', fileDigest: H('2'), fileByteLength: 200 } satisfies TeeFile],
        unhashed: 0,
        handedOff: ['p1'],
      }),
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

    await secondWrite;
    releaseFirstHash();
    await firstWrite;

    const exported = rows.filter(row => row.type === 'exported');
    const finished = rows.filter(row => row.type === 'export-finished');
    // The newer export (receipt-2-newer) must remain the last export and content-key owner.
    expect(lastExportOf(exported, finished)?.receiptId).toBe('receipt-2-newer');
    expect(sameContentIds(exported, new Map([['p1', H('b')]])).has('p1')).toBe(true);
    expect(sameContentIds(exported, new Map([['p1', H('a')]])).has('p1')).toBe(false);
    expect(lastWrittenNamesOf(exported).get('')?.byPhoto.get('p1')?.[0]).toBe('NewName.jpg');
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

  it('deduplicates repeated project/asked IDs in exportAccount and tracks NFC/case shared names across runs', () => {
    const account = exportAccount(
      ['p1', 'p1', 'p2', 'p3'],
      ['p1', 'p1', 'p2', 'stranger'],
      new Set(['p1', 'p2']),
      {
        termination: 'completed',
        unrequested: 0,
        summary: { total: 3, succeeded: 1, failed: [{ id: 'p2', title: 'P2', reason: 'bad' }] },
        delivery: { kind: 'folder', written: ['p1'], skipped: [] },
      },
    );
    expect(account).toEqual({
      inProject: 4,
      asked: 3,
      written: ['p1'],
      failed: ['p2'],
      notReached: ['stranger'],
      leftOut: ['p3'],
    });

    const writtenNames = lastWrittenNamesOf([
      { type: 'exported', seq: 1, refId: 'p1', receiptId: 'r1', fileName: 'Caf\u00e9.jpg', contentKey: null },
      { type: 'exported', seq: 2, refId: 'p2', receiptId: 'r2', fileName: 'CAFE\u0301.JPG', contentKey: null },
    ]);
    const root = writtenNames.get('');
    expect(root?.sharedNames.has('caf\u00e9.jpg')).toBe(true);
    expect(root?.latestOwnerByName.get('caf\u00e9.jpg')).toBe('p2');
  });
});
