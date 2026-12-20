import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { deleteProjectRecord } from './deleteProjectRecord';
import { leftAloneFrom, readLeftAlone, writeLeftAlone } from './lookScope';
import { createProjectRecordDb, type ProjectRecordDb, type RecordRead } from './projectRecordDb';
import type { RecordEventV1 } from './recordEvents';
import { EVENT_EXAMPLES, PROJECT } from './recordTestFixtures';

const decided = (seq: number, refId: string | null, decision: 'leave' | 'use-the-look' | 'suggest-a-look', lookMethodId = 'look-1'): RecordEventV1 =>
  ({ ...EVENT_EXAMPLES['left-alone-decided'], seq, refId, decision, lookMethodId });

let n = 0;
async function freshRecord() {
  n += 1;
  const database = new AutomationJobsDatabase({ databaseName: `look-scope-${n}`, indexedDb: new IDBFactory() });
  await database.list();
  return { database, record: createProjectRecordDb(database, { now: () => 10, keyRange: IDBKeyRange }) };
}

describe('leftAloneFrom', () => {
  it('lets the newest decision for a photo and look decide', () => {
    const events = [decided(1, 'a', 'leave'), decided(2, 'a', 'use-the-look'), decided(3, 'a', 'leave'), decided(4, 'b', 'leave'), decided(5, 'b', 'use-the-look')];
    expect([...leftAloneFrom(events, 'look-1')]).toEqual(['a']);
    // Read order does not matter: seq decides, so a later tab's opposite choice wins wherever it lands in the list.
    expect([...leftAloneFrom([...events].reverse(), 'look-1')]).toEqual(['a']);
  });

  it('counts only the asked look, and an app-named group or a row with no photo changes nothing', () => {
    const events = [decided(1, 'a', 'leave', 'look-2'), decided(2, 'b', 'leave'), decided(3, 'b', 'suggest-a-look'), decided(4, null, 'leave')];
    expect([...leftAloneFrom(events, 'look-1')]).toEqual(['b']);
    expect([...leftAloneFrom(events, 'look-2')]).toEqual(['a']);
  });
});

describe('readLeftAlone and writeLeftAlone', () => {
  it('writes one row per photo and reads every look back, with a later opposite choice winning', async () => {
    const { record } = await freshRecord();
    expect(await writeLeftAlone(record, PROJECT, 'look-1', ['a', 'b', 'b', 'c'], 'leave')).toEqual({ written: 3, refused: 0 });
    expect(await writeLeftAlone(record, PROJECT, 'look-2', ['a'], 'leave')).toEqual({ written: 1, refused: 0 });
    expect(await writeLeftAlone(record, PROJECT, 'look-1', ['b'], 'use-the-look')).toEqual({ written: 1, refused: 0 });
    const read = await readLeftAlone(record, PROJECT);
    expect(read.complete).toBe(true);
    expect([...read.byLook.get('look-1')!].sort()).toEqual(['a', 'c']);
    expect([...read.byLook.get('look-2')!]).toEqual(['a']);
    const rows = await record.readEventsOfType(PROJECT, 'left-alone-decided');
    expect(rows.rows.slice(0, 3).map(row => row.type === 'left-alone-decided' && [row.refId, row.count, row.actor])).toEqual([
      ['a', 3, 'person'], ['b', 3, 'person'], ['c', 3, 'person'],
    ]);
  });

  it('follows a truncated read to the end', async () => {
    const all = [decided(1, 'a', 'leave'), decided(2, 'b', 'leave'), decided(3, 'a', 'use-the-look'), decided(4, 'c', 'leave')];
    const asked: number[] = [];
    const paged: Pick<ProjectRecordDb, 'readEventsOfType'> = {
      readEventsOfType: async (_project, _type, options) => {
        const after = options?.afterSeq ?? 0;
        asked.push(after);
        const rest = all.filter(row => row.seq > after);
        return { rows: rest.slice(0, 2), unreadable: 0, truncated: rest.length > 2 } satisfies RecordRead<RecordEventV1>;
      },
    };
    const read = await readLeftAlone(paged, PROJECT);
    expect(asked).toEqual([0, 2]);
    expect(read.complete).toBe(true);
    expect([...read.byLook.get('look-1')!].sort()).toEqual(['b', 'c']);
  });

  it('marks an unreadable row or a failed read incomplete and still counts what it read', async () => {
    const { database, record } = await freshRecord();
    await writeLeftAlone(record, PROJECT, 'look-1', ['a'], 'leave');
    await database.transactProjectRecord(['projectRecord'], 'readwrite', async tx => {
      tx.objectStore('projectRecord').put({ ...decided(2, 'b', 'leave'), decision: 'from-a-later-build' });
    });
    const read = await readLeftAlone(record, PROJECT);
    expect(read.complete).toBe(false);
    expect([...read.byLook.get('look-1')!]).toEqual(['a']);

    const failing: Pick<ProjectRecordDb, 'readEventsOfType'> = { readEventsOfType: () => Promise.reject(new Error('closed')) };
    expect(await readLeftAlone(failing, PROJECT)).toEqual({ byLook: new Map(), complete: false });
  });

  it('never throws on a refused or failed write', async () => {
    const refusing: Pick<ProjectRecordDb, 'appendEvent'> = { appendEvent: async () => ({ ok: false, refusal: 'record-full' }) };
    expect(await writeLeftAlone(refusing, PROJECT, 'look-1', ['a', 'b'], 'leave')).toEqual({ written: 0, refused: 2 });
    const throwing: Pick<ProjectRecordDb, 'appendEvent'> = { appendEvent: () => Promise.reject(new Error('closed')) };
    expect(await writeLeftAlone(throwing, PROJECT, 'look-1', ['a'], 'leave')).toEqual({ written: 0, refused: 1 });
  });

  it('finds nothing after the permanent project delete removes the record', async () => {
    const { database, record } = await freshRecord();
    await writeLeftAlone(record, PROJECT, 'look-1', ['a', 'b'], 'leave');
    expect((await readLeftAlone(record, PROJECT)).byLook.get('look-1')?.size).toBe(2);
    await deleteProjectRecord(database, PROJECT, IDBKeyRange);
    expect(await readLeftAlone(record, PROJECT)).toEqual({ byLook: new Map(), complete: true });
  });

  it('batches writes into transactions of at most 250 rows', async () => {
    const { database } = await freshRecord();
    let txCount = 0;
    const counting = createProjectRecordDb({
      transactProjectRecord: (stores, mode, work) => {
        txCount += 1;
        return database.transactProjectRecord(stores, mode, work);
      },
    }, { now: () => 10, keyRange: IDBKeyRange });
    const ids = Array.from({ length: 520 }, (_, i) => `photo-${i}`);
    expect(await writeLeftAlone(counting, PROJECT, 'look-1', ids, 'leave')).toEqual({ written: 520, refused: 0 });
    expect(txCount).toBe(3);
    const read = await readLeftAlone(counting, PROJECT);
    expect(read.complete).toBe(true);
    expect(read.byLook.get('look-1')?.size).toBe(520);
  });

  it('falls back per row when a batch hits record-full so remaining slots still land', async () => {
    const { database, record } = await freshRecord();
    await database.transactProjectRecord(['projectRecord'], 'readwrite', async tx => {
      tx.objectStore('projectRecord').put({ ...decided(499_998, 'seed', 'leave') });
    });
    expect(await writeLeftAlone(record, PROJECT, 'look-1', ['a', 'b', 'c', 'd', 'e'], 'leave')).toEqual({ written: 2, refused: 3 });
    const rows = (await record.readEventsOfType(PROJECT, 'left-alone-decided')).rows;
    expect(rows.map(row => [row.seq, row.refId])).toEqual([[499_998, 'seed'], [499_999, 'a'], [500_000, 'b']]);
  });
});
