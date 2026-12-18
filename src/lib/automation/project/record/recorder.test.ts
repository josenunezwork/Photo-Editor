import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { createProjectRecordDb, type ProjectRecordDb } from './projectRecordDb';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import { catchUpLookRun, catchUpLookRunItem, lookRunFactsFromScope, recordFullSizeResult, type LookRunFactsV1, type LookRunItemLike, type LookRunSource } from './recorder';
import { H, PROJECT } from './recordTestFixtures';
import { readinessOf } from './verifierResult';

const checks = [
  { metric: 'subject-fill', revision: 'subject-fill-v1', digest: H('5'), tolerance: 0.05 },
  { metric: 'tone-clipping', revision: 'tone-clipping-v1', digest: H('7'), maximum: 0.02 },
] as const;

const draftJson = JSON.stringify({
  failures: [], outputPixelDigest: H('d'),
  checks: [
    { metric: 'subject-fill', required: true, status: 'unavailable', value: null, reason: 'full-size-check-at-keep' },
    { metric: 'tone-clipping', required: true, status: 'pass', value: 0.01, reason: null },
  ],
});
const failureJson = JSON.stringify({
  failures: ['subject-fill:outside-method-threshold'],
  checks: [{ metric: 'subject-fill', required: true, status: 'fail', value: 0.2, reason: 'outside-method-threshold' }],
});
const fullReceipt = {
  failures: [], outputPixelDigest: H('f'),
  checks: [
    { metric: 'subject-fill', required: true, status: 'pass' as const, value: 0.01, reason: null },
    { metric: 'tone-clipping', required: true, status: 'pass' as const, value: 0.01, reason: null },
  ],
};

const target = (i: number) => ({
  headTileDocumentId: `tile-${i}`, revisionAtAdd: 1, versionCount: 1,
  sourceJson: JSON.stringify({ revision: 'snapshot:1', originalByteDigest: H('2'), pixelDigest: H('1'), width: 1200, height: 800, decoder: 'library-snapshot-composite-v1' }),
});

function facts(count: number): LookRunFactsV1 {
  return {
    checks, parameters: null, look: { lookMethodId: 'look-1', lookContentDigest: H('3'), invocationDigest: H('4') },
    code: { implementationDigest: H('9'), catalogDigest: H('a') }, targets: Array.from({ length: count }, (_, i) => target(i)),
  };
}

function source(items: LookRunItemLike[], count = items.length): LookRunSource & { items: LookRunItemLike[] } {
  return {
    items,
    readRun: async () => facts(count),
    async listItems() { return this.items; },
    async readItem(_jobId, ordinal) { return this.items.find(item => item.ordinal === ordinal) ?? null; },
    replacementEpochOf: () => 0,
    resultIsCurrent: () => true,
  };
}

describe('look run recorder', () => {
  let db: ProjectRecordDb;
  let counter = 0;

  beforeEach(async () => {
    counter += 1;
    const database = new AutomationJobsDatabase({ databaseName: `recorder-${counter}`, indexedDb: new IDBFactory() });
    await database.list();
    db = createProjectRecordDb(database, { now: Date.now, keyRange: IDBKeyRange });
  });

  it('writes the same rows and events however many times it catches up (bar D)', async () => {
    const run = source([
      { ordinal: 0, documentRefId: 'ref-0', methodResult: { executionJson: draftJson } },
      { ordinal: 1, documentRefId: 'ref-1', methodFailureJson: failureJson },
      { ordinal: 2, documentRefId: 'ref-2', methodResult: { executionJson: draftJson }, methodKeep: { operationId: 'op-2', state: 'kept' } },
      { ordinal: 3, documentRefId: 'ref-3' },
    ]);
    const first = await catchUpLookRun(db, run, PROJECT, 'job-1');
    expect(first).toEqual({ wrote: 4, skipped: 0, failed: 0 });
    const rows = (await db.readResultEvidenceOfJob('job-1')).rows;
    const events = (await db.readEvents(PROJECT)).rows;
    expect(rows.map(r => [r.ordinal, readinessOf(r.verifiers)])).toEqual([[0, 'draft'], [1, 'needs-you'], [2, 'draft']]);
    expect(events.map(e => e.type)).toEqual(['result-kept']);

    const second = await catchUpLookRun(db, run, PROJECT, 'job-1');
    expect(second.wrote).toBe(0);
    expect(second.failed).toBe(0);
    expect((await db.readResultEvidenceOfJob('job-1')).rows).toEqual(rows);
    expect((await db.readEvents(PROJECT)).rows).toEqual(events);
  });

  it('writes kept then undone for one operation when Keep and Undo land between catch-ups', async () => {
    const run = source([{ ordinal: 0, documentRefId: 'ref-0', methodResult: { executionJson: draftJson } }]);
    await catchUpLookRun(db, run, PROJECT, 'job-1');
    run.items = [{ ...run.items[0]!, methodKeep: { operationId: 'op-1', state: 'kept' } }];
    await catchUpLookRun(db, run, PROJECT, 'job-1');
    run.items = [{ ...run.items[0]!, methodKeep: { operationId: 'op-1', state: 'undone' } }];
    await catchUpLookRun(db, run, PROJECT, 'job-1');
    await catchUpLookRun(db, run, PROJECT, 'job-1');
    const events = (await db.readEventsOfPhoto(PROJECT, 'ref-0')).rows;
    expect(events.map(e => [e.type, 'operationId' in e ? e.operationId : null])).toEqual([['result-kept', 'op-1'], ['result-undone', 'op-1']]);
    expect(events[0]).toMatchObject({ actor: 'person', resultId: 'method:job-1:0', jobId: 'job-1' });
  });

  it('writes each event once when catch-ups and full-size writes overlap (bar D)', async () => {
    const run = source([
      { ordinal: 0, documentRefId: 'ref-0', methodResult: { executionJson: draftJson }, methodKeep: { operationId: 'op-1', state: 'undone' } },
      { ordinal: 1, documentRefId: 'ref-1', methodResult: { executionJson: draftJson }, methodKeep: { operationId: 'op-2', state: 'kept' } },
    ]);
    const full = { project: PROJECT, refId: 'ref-1', jobId: 'job-1', ordinal: 1, receipt: fullReceipt, checks, replacementEpoch: 0 };
    await Promise.all([
      catchUpLookRun(db, run, PROJECT, 'job-1'), catchUpLookRun(db, run, PROJECT, 'job-1'),
      recordFullSizeResult(db, full), catchUpLookRun(db, run, PROJECT, 'job-1'),
    ]);
    const types = async (refId: string) => (await db.readEventsOfPhoto(PROJECT, refId)).rows.map(e => e.type);
    expect(await types('ref-0')).toEqual(['result-kept', 'result-undone']);
    expect(await types('ref-1')).toEqual(['result-kept']);
  });

  it('catches up one photo without reading the whole run: draft, then full-size, then the kept event', async () => {
    const run = source([
      { ordinal: 0, documentRefId: 'ref-0', methodResult: { executionJson: draftJson } },
      { ordinal: 1, documentRefId: 'ref-1', methodResult: { executionJson: draftJson }, methodKeep: { operationId: 'op-1', state: 'kept' } },
    ]);
    run.listItems = () => Promise.reject(new Error('the whole run was read'));
    expect(await catchUpLookRunItem(db, run, PROJECT, 'job-1', 1, { receipt: fullReceipt })).toEqual({ wrote: 2, skipped: 0, failed: 0 });
    const rows = (await db.readResultEvidenceOfJob('job-1')).rows;
    expect(rows.map(r => [r.ordinal, r.stage])).toEqual([[1, 'draft'], [1, 'full-size']]);
    expect((await db.readEventsOfPhoto(PROJECT, 'ref-1')).rows[0]).toMatchObject({ type: 'result-kept', outputDigest: H('f') });
    expect(await catchUpLookRunItem(db, run, PROJECT, 'job-1', 1, { receipt: fullReceipt })).toMatchObject({ wrote: 0, failed: 0 });
    expect(await catchUpLookRunItem(db, run, PROJECT, 'job-1', 7)).toEqual({ wrote: 0, skipped: 0, failed: 0 });
  });

  it('writes no draft row for a result made before its photo was replaced, but still its kept event', async () => {
    const run = source([
      { ordinal: 0, documentRefId: 'ref-0', methodResult: { executionJson: draftJson }, methodKeep: { operationId: 'op-1', state: 'kept' } },
      { ordinal: 1, documentRefId: 'ref-1', methodResult: { executionJson: draftJson } },
    ]);
    run.resultIsCurrent = item => item.documentRefId !== 'ref-0';
    expect(await catchUpLookRun(db, run, PROJECT, 'job-1')).toEqual({ wrote: 2, skipped: 1, failed: 0 });
    expect((await db.readResultEvidenceOfJob('job-1')).rows.map(r => r.refId)).toEqual(['ref-1']);
    expect((await db.readEventsOfPhoto(PROJECT, 'ref-0')).rows.map(e => e.type)).toEqual(['result-kept']);
    expect(await catchUpLookRunItem(db, run, PROJECT, 'job-1', 0, { receipt: fullReceipt })).toMatchObject({ wrote: 0 });
    expect((await db.readResultEvidenceOfJob('job-1')).rows.map(r => r.refId)).toEqual(['ref-1']);
  });

  it('holds Keep\'s measurement until the photo is kept, and writes nothing for it before', async () => {
    const run = source([{ ordinal: 0, documentRefId: 'ref-0', methodResult: { executionJson: draftJson } }]);
    const measured = { receipt: fullReceipt, onlyWhenKept: true };
    expect(await catchUpLookRunItem(db, run, PROJECT, 'job-1', 0, measured)).toEqual({ wrote: 1, skipped: 0, failed: 0, waiting: true });
    expect((await db.readResultEvidenceOfJob('job-1')).rows.map(r => r.stage)).toEqual(['draft']);
    run.items = [{ ...run.items[0]!, methodKeep: { operationId: 'op-1', state: 'kept' } }];
    expect(await catchUpLookRunItem(db, run, PROJECT, 'job-1', 0, measured)).toEqual({ wrote: 1, skipped: 1, failed: 0 });
    expect((await db.readResultEvidenceOfJob('job-1')).rows.map(r => r.stage)).toEqual(['draft', 'full-size']);
  });

  it('writes the missing kept event before the undone one when only the undo was seen', async () => {
    const run = source([{ ordinal: 0, documentRefId: 'ref-0', methodResult: { executionJson: draftJson }, methodKeep: { operationId: 'op-9', state: 'undone' } }]);
    await catchUpLookRun(db, run, PROJECT, 'job-1');
    expect((await db.readEventsOfPhoto(PROJECT, 'ref-0')).rows.map(e => e.type)).toEqual(['result-kept', 'result-undone']);
  });

  it('works through a long run in slices and writes every photo', async () => {
    const items = Array.from({ length: 120 }, (_, i) => ({ ordinal: i, documentRefId: `ref-${i}`, methodResult: { executionJson: draftJson } }));
    expect(await catchUpLookRun(db, source(items), PROJECT, 'job-1')).toEqual({ wrote: 120, skipped: 0, failed: 0 });
  });

  it('writes the full-size row from the draft\'s basis, once, and names its picture on the kept event', async () => {
    const run = source([{ ordinal: 0, documentRefId: 'ref-0', methodResult: { executionJson: draftJson } }]);
    const input = { project: PROJECT, refId: 'ref-0', jobId: 'job-1', ordinal: 0, receipt: fullReceipt, checks, replacementEpoch: 0 };
    await recordFullSizeResult(db, input);
    expect((await db.readResultEvidenceOfJob('job-1')).rows).toEqual([]);
    await catchUpLookRun(db, run, PROJECT, 'job-1');
    await recordFullSizeResult(db, input);
    await recordFullSizeResult(db, input);
    const read = await db.readResultEvidence(PROJECT, 'ref-0', 'method:job-1:0');
    expect(read.fullSize).not.toBeNull();
    expect(readinessOf(read.fullSize!.verifiers)).toBe('ready');
    expect(read.fullSize!.basisDigest).toBe(read.draft!.basisDigest);
    run.items = [{ ...run.items[0]!, methodKeep: { operationId: 'op-1', state: 'kept' } }];
    await catchUpLookRun(db, run, PROJECT, 'job-1');
    expect((await db.readEventsOfPhoto(PROJECT, 'ref-0')).rows[0]).toMatchObject({ type: 'result-kept', outputDigest: H('f'), basisDigest: read.draft!.basisDigest });
  });

  it('resolves when every record write refuses (bar G)', async () => {
    const refusing = new Proxy(db, {
      get(target, prop) {
        const name = String(prop);
        if (name.startsWith('write') || name === 'appendEvent') return async () => ({ ok: false, refusal: 'record-full' });
        return Reflect.get(target, prop) as unknown;
      },
    });
    const run = source([{ ordinal: 0, documentRefId: 'ref-0', methodResult: { executionJson: draftJson }, methodKeep: { operationId: 'op-1', state: 'kept' } }]);
    const counts = await catchUpLookRun(refusing, run, PROJECT, 'job-1');
    expect(counts.wrote).toBe(0);
    expect(counts.failed).toBeGreaterThan(0);
    await expect(recordFullSizeResult(refusing, { project: PROJECT, refId: 'ref-0', jobId: 'job-1', ordinal: 0, receipt: fullReceipt, checks, replacementEpoch: 0 })).resolves.toBeUndefined();
  });

  it('resolves when the store throws and when the source throws (bar G)', async () => {
    const throwing = createProjectRecordDb({ transactProjectRecord: () => { throw new Error('store gone'); } }, { now: Date.now, keyRange: IDBKeyRange });
    const run = source([{ ordinal: 0, documentRefId: 'ref-0', methodResult: { executionJson: draftJson }, methodKeep: { operationId: 'op-1', state: 'kept' } }]);
    await expect(catchUpLookRun(throwing, run, PROJECT, 'job-1')).resolves.toMatchObject({ wrote: 0 });
    await expect(recordFullSizeResult(throwing, { project: PROJECT, refId: 'ref-0', jobId: 'job-1', ordinal: 0, receipt: fullReceipt, checks, replacementEpoch: 0 })).resolves.toBeUndefined();
    const broken: LookRunSource = { readRun: () => Promise.reject(new Error('jobs gone')), listItems: async () => [], readItem: async () => null, replacementEpochOf: () => 0, resultIsCurrent: () => true };
    await expect(catchUpLookRun(db, broken, PROJECT, 'job-1')).resolves.toMatchObject({ wrote: 0, failed: 1 });
  });

  it('skips a photo no longer in the project and an unreadable stored receipt', async () => {
    const run = source([
      { ordinal: 0, documentRefId: 'gone', methodResult: { executionJson: draftJson } },
      { ordinal: 1, documentRefId: 'ref-1', methodResult: { executionJson: '{"not":"a receipt"}' } },
    ]);
    run.replacementEpochOf = refId => (refId === 'gone' ? null : 0);
    expect(await catchUpLookRun(db, run, PROJECT, 'job-1')).toEqual({ wrote: 0, skipped: 1, failed: 0 });
  });

  it('reads the run facts from a real look job\'s stored scope, and nothing from a broken one', async () => {
    const s = await methodJobTestSetup();
    const job = (await s.database.loadItemWithJob('method-job', 0)).job!;
    const scope = job.plan.projectMethod!;
    const version = JSON.parse(scope.versionJson) as { methodId: string; contentDigest: string; definition: { artifact: { checks: unknown[] } } };
    const facts = lookRunFactsFromScope(scope, H('9'));
    expect(facts).not.toBeNull();
    expect(facts!.look).toMatchObject({ lookMethodId: version.methodId, lookContentDigest: version.contentDigest });
    expect(facts!.checks).toHaveLength(version.definition.artifact.checks.length);
    expect(facts!.checks.length).toBeGreaterThan(0);
    expect(facts!.targets).toBe(scope.targets);
    expect(lookRunFactsFromScope({ ...scope, proofJson: '{}' }, H('9'))).toBeNull();
    expect(lookRunFactsFromScope({ ...scope, versionJson: 'nope' }, H('9'))).toBeNull();
    expect(lookRunFactsFromScope(scope, 'not-a-digest')).toBeNull();
  });
});
