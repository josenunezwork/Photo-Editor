// Red until `recordEvents.ts` joins the two rows (mount note A of ps-m6-record): the record then stores and decodes them.
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { NewSentEvent, NewSpentEvent } from '@/lib/automation/project/groupEngine/groupSendRecord';
import { createProjectRecordDb, type ProjectRecordDb } from './projectRecordDb';
import { decodeRecordEvent, type NewRecordEvent } from './recordEvents';
import { H, PROJECT } from './recordTestFixtures';

const sent: NewSentEvent = {
  ...PROJECT, actor: 'person', refId: 'ref-1', jobId: 'job-1', type: 'sent', approvalDigest: H('a'), sentTo: 'Image engine', whole: false, first: true,
};
const spent: NewSpentEvent = {
  ...PROJECT, actor: 'person', refId: null, jobId: 'job-1', type: 'spent', approvalDigest: H('a'), settledMicros: 0, limitMicros: 2_000_000, photos: 1, ended: 'stopped',
};
// Before the mount these two types are not `NewRecordEvent` members; after it the cast is a no-op.
const asNew = (event: unknown) => event as NewRecordEvent;

let n = 0;
let record: ProjectRecordDb;
beforeEach(async () => {
  n += 1;
  const database = new AutomationJobsDatabase({ databaseName: `engine-send-mount-${n}`, indexedDb: new IDBFactory() });
  await database.list();
  record = createProjectRecordDb(database, { now: () => 10, keyRange: IDBKeyRange });
});

describe('engine send rows in the record', () => {
  it('stores and decodes a sent and a spent row', async () => {
    for (const event of [sent, spent]) {
      const write = await record.appendEvent(asNew(event));
      expect(write.ok).toBe(true);
      if (write.ok) expect(decodeRecordEvent(write.value)).toMatchObject(event);
    }
    const read = await record.readEventsOfType(PROJECT, asNew(sent).type);
    expect(read.unreadable).toBe(0);
    expect(read.rows).toHaveLength(1);
  });

  it('refuses a sent row written by a run', async () => {
    const write = await record.appendEvent(asNew({ ...sent, actor: 'run' }));
    expect(write.ok).toBe(false);
  });
});
