import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { readLeftAlone, writeLeftAlone } from './lookScope';
import { createProjectRecordDb, type ProjectRecordDb } from './projectRecordDb';
import { catchUpLookRun, type LookRunFactsV1, type LookRunItemLike, type LookRunSource } from './recorder';
import { H, PROJECT } from './recordTestFixtures';

// Two tabs open on one project each have their own record handle, so the recorder's write queue (one per handle) does
// not order them. Evidence rows are added once by key whoever writes first; an event the two append at once may be
// stored twice. This file proves that a duplicate is harmless to every reader of the record.

const checks = [{ metric: 'tone-clipping', revision: 'tone-clipping-v1', digest: H('7'), maximum: 0.02 }] as const;
const draftJson = JSON.stringify({ failures: [], outputPixelDigest: H('d'),
  checks: [{ metric: 'tone-clipping', required: true, status: 'pass', value: 0.01, reason: null }] });
const target = (i: number) => ({
  headTileDocumentId: `tile-${i}`, revisionAtAdd: 1, versionCount: 1,
  sourceJson: JSON.stringify({ revision: 'snapshot:1', originalByteDigest: H('2'), pixelDigest: H('1'), width: 1200, height: 800, decoder: 'library-snapshot-composite-v1' }),
});
const facts = (count: number): LookRunFactsV1 => ({
  checks, parameters: null, look: { lookMethodId: 'look-1', lookContentDigest: H('3'), invocationDigest: H('4') },
  code: { implementationDigest: H('9'), catalogDigest: H('a') }, targets: Array.from({ length: count }, (_, i) => target(i)),
});
function source(items: LookRunItemLike[]): LookRunSource {
  return {
    readRun: async () => facts(items.length),
    listItems: async () => items,
    readItem: async (_jobId, ordinal) => items.find(item => item.ordinal === ordinal) ?? null,
    replacementEpochOf: () => 0,
    resultIsCurrent: () => true,
  };
}

/** Two tabs: two databases and two record handles over the same stored data. */
async function twoTabs(name: string): Promise<[ProjectRecordDb, ProjectRecordDb]> {
  const indexedDb = new IDBFactory();
  const open = async () => {
    const database = new AutomationJobsDatabase({ databaseName: name, indexedDb });
    await database.list();
    return createProjectRecordDb(database, { now: Date.now, keyRange: IDBKeyRange });
  };
  return [await open(), await open()];
}

describe('two tabs writing one project record at once', () => {
  it('stores each result row once and leaves every reader with the same answer as one tab', async () => {
    const [left, right] = await twoTabs('two-tabs-evidence');
    const run = source([
      { ordinal: 0, documentRefId: 'ref-0', methodResult: { executionJson: draftJson }, methodKeep: { operationId: 'op-0', state: 'kept' } },
      { ordinal: 1, documentRefId: 'ref-1', methodResult: { executionJson: draftJson }, methodKeep: { operationId: 'op-1', state: 'undone' } },
    ]);
    await Promise.all([catchUpLookRun(left, run, PROJECT, 'job-1'), catchUpLookRun(right, run, PROJECT, 'job-1')]);

    // Evidence: one draft row per result, whichever tab wrote it.
    const rows = (await left.readResultEvidenceOfJob('job-1')).rows;
    expect(rows.map(row => `${row.resultId}:${row.stage}`).sort()).toEqual(['method:job-1:0:draft', 'method:job-1:1:draft']);

    // Events: the recorder's own reader sees the event present, so a later catch-up from either tab adds nothing.
    const before = (await left.readEvents(PROJECT)).rows.length;
    expect(await catchUpLookRun(left, run, PROJECT, 'job-1')).toMatchObject({ wrote: 0, failed: 0 });
    expect(await catchUpLookRun(right, run, PROJECT, 'job-1')).toMatchObject({ wrote: 0, failed: 0 });
    expect((await right.readEvents(PROJECT)).rows.length).toBe(before);
    // Whatever was stored twice names one operation each: a reader counting kept photos by operation counts each once.
    const kept = (await left.readEvents(PROJECT)).rows.filter(event => event.type === 'result-kept');
    expect(new Set(kept.map(event => event.operationId))).toEqual(new Set(['op-0', 'op-1']));
    const undone = (await left.readEvents(PROJECT)).rows.filter(event => event.type === 'result-undone');
    expect(new Set(undone.map(event => event.operationId))).toEqual(new Set(['op-1']));
  });

  it('reads the same left-alone photos when both tabs wrote the same choice, and the newest choice wins across tabs', async () => {
    const [left, right] = await twoTabs('two-tabs-scope');
    await Promise.all([
      writeLeftAlone(left, PROJECT, 'look-1', ['a', 'b', 'c'], 'leave'),
      writeLeftAlone(right, PROJECT, 'look-1', ['a', 'b', 'c'], 'leave'),
    ]);
    expect((await left.readEventsOfType(PROJECT, 'left-alone-decided')).rows.length).toBe(6);
    for (const db of [left, right]) expect((await readLeftAlone(db, PROJECT)).byLook.get('look-1')).toEqual(new Set(['a', 'b', 'c']));
    await writeLeftAlone(right, PROJECT, 'look-1', ['b'], 'use-the-look');
    for (const db of [left, right]) expect((await readLeftAlone(db, PROJECT)).byLook.get('look-1')).toEqual(new Set(['a', 'c']));
  });
});
