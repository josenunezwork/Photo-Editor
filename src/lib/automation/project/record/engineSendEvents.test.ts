import { describe, expect, it, beforeEach } from 'vitest';

import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { ENGINE_SEND_EVENT_RULES, MAX_SENT_TO, type EngineSendEventRule } from './engineSendEvents';
import { MAX_RECORD_EVENT_BYTES, decodeRecordEvent, type NewRecordEvent } from './recordEvents';
import { H, INSTALL, PROJECT } from './recordTestFixtures';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { NewSentEvent, NewSpentEvent } from '@/lib/automation/project/groupEngine/groupSendRecord';
import { createProjectRecordDb, type ProjectRecordDb } from './projectRecordDb';

// A local copy of `decodeRecordEvent`'s per-rule read (recordEvents.ts): exact keys, actor, refId and jobId needs, then
// the payload check. The real decoder reads these rules only after the mount; this lets the rules be tested before it.
const BASE_KEYS = ['v', 'projectId', 'projectCreatedAt', 'seq', 'at', 'installId', 'actor', 'refId', 'jobId', 'type'];
const meets = (need: EngineSendEventRule['refId'], value: unknown) => (need === 'null' ? value === null : need === 'set' ? value !== null : true);
function reads(rule: EngineSendEventRule, row: Record<string, unknown>): boolean {
  const r = readExactDataRecord(row, { required: [...BASE_KEYS, ...rule.keys] });
  return r !== null && rule.actors.includes(r.actor as never) && meets(rule.refId, r.refId) && meets(rule.jobId, r.jobId) && rule.valid(r);
}

// Copied from `FORBIDDEN_KEY` in src/lib/automation/project/jobs/types.ts:589 (the durable-metadata key check).
const FORBIDDEN_KEY = /(?:api.?key|access.?token|refresh.?token|authorization|password|secret|cookie|raw.?response|response.?body|pixel|image|binary|thumbnail|base64)/i;

const base = { v: 1, ...PROJECT, seq: 1, at: 10, installId: INSTALL } as const;
const sentRow = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...base, actor: 'person', refId: 'ref-1', jobId: 'job-1', type: 'sent',
  approvalDigest: H('a'), sentTo: 'Image engine (made-up provider)', whole: false, first: true, ...over,
});
const spentRow = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...base, actor: 'person', refId: null, jobId: 'job-1', type: 'spent',
  approvalDigest: H('a'), settledMicros: 840_000, limitMicros: 2_000_000, photos: 12, ended: 'done', ...over,
});
const { sent, spent } = ENGINE_SEND_EVENT_RULES;

describe('engine send record rows', () => {
  it('each rule accepts one well-formed row', () => {
    expect(reads(sent, sentRow())).toBe(true);
    expect(reads(spent, spentRow())).toBe(true);
    expect(reads(spent, spentRow({ settledMicros: 0, ended: 'stopped' }))).toBe(true);
  });

  it('refuses every actor but the person', () => {
    for (const actor of ['remembered', 'run', 'import']) {
      expect(reads(sent, sentRow({ actor }))).toBe(false);
      expect(reads(spent, spentRow({ actor }))).toBe(false);
    }
  });

  it('refuses a missing key and an extra key', () => {
    const { first: _first, ...noFirst } = sentRow();
    const { ended: _ended, ...noEnded } = spentRow();
    expect(reads(sent, noFirst)).toBe(false);
    expect(reads(spent, noEnded)).toBe(false);
    expect(reads(sent, sentRow({ words: 'x' }))).toBe(false);
    expect(reads(spent, spentRow({ fileName: 'x' }))).toBe(false);
  });

  it('needs a photo on sent and none on spent', () => {
    expect(reads(sent, sentRow({ refId: null }))).toBe(false);
    expect(reads(spent, spentRow({ refId: 'ref-1' }))).toBe(false);
    expect(reads(sent, sentRow({ jobId: null }))).toBe(false);
    expect(reads(spent, spentRow({ jobId: null }))).toBe(false);
  });

  it('checks the payload', () => {
    expect(reads(sent, sentRow({ sentTo: '' }))).toBe(false);
    expect(reads(sent, sentRow({ sentTo: 'x'.repeat(MAX_SENT_TO) }))).toBe(true);
    expect(reads(sent, sentRow({ sentTo: 'x'.repeat(MAX_SENT_TO + 1) }))).toBe(false);
    expect(reads(sent, sentRow({ approvalDigest: 'not-a-hash' }))).toBe(false);
    expect(reads(sent, sentRow({ whole: 'yes' }))).toBe(false);
    expect(reads(spent, spentRow({ photos: 0 }))).toBe(false);
    expect(reads(spent, spentRow({ photos: 5_001 }))).toBe(false);
    expect(reads(spent, spentRow({ limitMicros: 0 }))).toBe(false);
    expect(reads(spent, spentRow({ settledMicros: 1e12 + 1 }))).toBe(false);
    expect(reads(spent, spentRow({ settledMicros: -1 }))).toBe(false);
    expect(reads(spent, spentRow({ ended: 'failed' }))).toBe(false);
  });

  it('names no key the durable-metadata check refuses', () => {
    for (const key of [...sent.keys, ...spent.keys]) expect(key).not.toMatch(FORBIDDEN_KEY);
  });

  it('keeps a maximal row under the record row limit', () => {
    const longest = (n: number) => 'x'.repeat(n);
    const maxSent = sentRow({ projectId: longest(256), refId: longest(256), jobId: longest(600), sentTo: longest(MAX_SENT_TO) });
    const maxSpent = spentRow({ projectId: longest(256), jobId: longest(600), settledMicros: 1e12, limitMicros: 1e12, photos: 5_000, ended: 'stopped' });
    for (const row of [maxSent, maxSpent]) expect(new TextEncoder().encode(JSON.stringify(row)).length).toBeLessThan(MAX_RECORD_EVENT_BYTES);
  });
});

// Red until `recordEvents.ts` joins the two rows (mount note A of ps-m6-record): the record then stores and decodes them.
describe('engineSendEvents.mount', () => {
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
});
