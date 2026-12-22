import { describe, expect, it } from 'vitest';

import { EXPORT_EVENT_RULES } from '@/lib/automation/project/record/exportEvents';
import type { SettledExportResult } from './exportAccount';
import { lastExportOf, lastWrittenNamesOf, sameContentIds } from './exportChanged';
import { writeExportRecord, type ExportRecordPort } from './exportRecordWriter';
import { writeMultiPresetExportRecord } from './multiPresetExportRecord';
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
});
