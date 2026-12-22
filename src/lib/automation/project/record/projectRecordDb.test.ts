import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, afterEach, vi } from 'vitest';

import { AutomationJobsDatabase, AUTOMATION_JOBS_DB_VERSION } from '@/lib/automation/project/jobs/database';
import { assertDurableAutomationMetadataSafe } from '@/lib/automation/project/jobs/types';
import { createProjectRecordDb, MAX_APPEND_EVENTS_BATCH, type ProjectRecordDb, type ProjectRecordDbPort } from './projectRecordDb';
import { unattendedTurnedOn, type NewRecordEvent, type RecordEventV1 } from './recordEvents';
import { RECORD_INSTALL_ID } from './recordPrimitives';
import type { PhotoFeaturesV1, PhotoLatestV1, RunBindingV1 } from './recordStores';
import { MAX_ACTIVE_REMEMBERED_FIXES, actionDigestOf, type RememberedFixV1 } from './rememberedFix';
import { EVENT_EXAMPLES, H, PROJECT, testBasis, testEvidence } from './recordTestFixtures';
import { RECORD_REMOVAL_PENDING_KEY } from './deleteProjectRecord';
import { projectRecord, resetProjectRecordHandleForTests } from './projectRecordHandle';
import { readLeftAlone, writeLeftAlone } from './lookScope';
import { catchUpLookRun, type LookRunFactsV1, type LookRunItemLike, type LookRunSource } from './recorder';

const OTHER = { projectId: 'project-2', projectCreatedAt: 1_700_000_000_000 } as const;
const WRITE_METHODS = new Set(['add', 'put', 'delete', 'clear']);

function newEvent<T extends RecordEventV1['type']>(type: T, overrides: Record<string, unknown> = {}): NewRecordEvent {
  const { v: _v, seq: _seq, at: _at, installId: _installId, ...rest } = EVENT_EXAMPLES[type];
  return { ...rest, ...overrides } as unknown as NewRecordEvent;
}

const features = (): PhotoFeaturesV1 => ({
  v: 1, ...PROJECT, refId: 'ref-1', sourceKey: 'source-key-1', replacementEpoch: 0, classifier: 'scene-v1', backdrop: 'plain-light',
  lighting: 'even', width: 1200, height: 800, measuredAt: 5,
});
const latest = (): PhotoLatestV1 => ({
  v: 1, ...PROJECT, refId: 'ref-1', lookMethodId: 'look-1', replacementEpoch: 0, state: { state: 'none' }, jobId: null, ordinal: null,
  basisDigest: null, intentDigest: null, kept: null, updatedSeq: 0, updatedAt: 9,
});
const binding = (): RunBindingV1 => ({
  v: 1, jobId: 'job-1', ...PROJECT, lookMethodId: 'look-1', lookContentDigest: H('3'),
  limits: { startedBy: 'person', leavesDevice: false, spendCeilingMicros: 0 }, fixes: [], fixSetDigest: H('7'), scope: null, createdAt: 3,
});
const fixInput = (id = 'fix-1') => ({
  project: PROJECT, id, scope: { kind: 'hold-reason', lookMethodId: 'look-1', reason: 'margin-text' } as const,
  action: { kind: 'override', override: 'margin-text-leave-out' } as const, origin: 'explicit' as const, fromEventSeqs: [], by: 'person' as const,
});

describe('project record store', () => {
  let factory: IDBFactory;
  let name: string;
  let counter = 0;
  let calls: string[];
  let txCount: number;
  let store: ProjectRecordDb;
  let clock: number;

  function openRaw(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = factory.open(name, AUTOMATION_JOBS_DB_VERSION);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('raw open failed'));
    });
  }
  async function putRaw(storeName: string, value: unknown): Promise<void> {
    const db = await openRaw();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('raw put failed'));
    });
    db.close();
  }
  async function putRawMany(storeName: string, values: readonly unknown[]): Promise<void> {
    const db = await openRaw();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      for (const value of values) tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('raw put failed'));
    });
    db.close();
  }
  async function getAllRaw(storeName: string): Promise<unknown[]> {
    const db = await openRaw();
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction(storeName).objectStore(storeName).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  }

  /** Wraps `tx.objectStore` so every write call is counted by store and method. */
  function countingPort(database: AutomationJobsDatabase): ProjectRecordDbPort {
    const bind = <T extends object>(target: T, wrap?: (prop: PropertyKey, value: unknown) => unknown) => new Proxy(target, {
      get(object, prop) {
        const value = Reflect.get(object, prop, object) as unknown;
        const wrapped = wrap?.(prop, value);
        if (wrapped !== undefined) return wrapped;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(object) : value;
      },
    });
    return {
      transactProjectRecord: (stores, mode, work) => {
        txCount += 1;
        return database.transactProjectRecord(stores, mode, tx => work(bind(tx, (prop) => {
          if (prop !== 'objectStore') return undefined;
          return (storeName: string) => bind(tx.objectStore(storeName), (method, fn) => {
            if (typeof method !== 'string' || !WRITE_METHODS.has(method) || typeof fn !== 'function') return undefined;
            return (...args: unknown[]) => { calls.push(`${storeName}.${method}`); return (fn as (...a: unknown[]) => unknown).apply(tx.objectStore(storeName), args); };
          });
        })));
      },
    };
  }

  beforeEach(async () => {
    factory = new IDBFactory();
    counter += 1;
    name = `project-record-${counter}`;
    calls = [];
    txCount = 0;
    clock = 100;
    const database = new AutomationJobsDatabase({ databaseName: name, indexedDb: factory });
    await database.list();
    let byte = 0;
    store = createProjectRecordDb(countingPort(database), {
      now: () => (clock += 1),
      keyRange: IDBKeyRange,
      randomBytes: length => Uint8Array.from({ length }, () => (byte += 17) & 0xff),
    });
  });

  it('numbers events densely from 1 within each project, even when two appends start together', async () => {
    const [a, b] = await Promise.all([store.appendEvent(newEvent('fix-proposed')), store.appendEvent(newEvent('fix-proposed'))]);
    expect([a, b].map(r => (r.ok ? r.value.seq : 0)).sort()).toEqual([1, 2]);
    const other = await store.appendEvent(newEvent('fix-proposed', OTHER));
    expect(other.ok && other.value.seq).toBe(1);
  });

  it('appends only: a repeated input gets the next seq and leaves earlier rows unchanged', async () => {
    for (let i = 0; i < 3; i += 1) await store.appendEvent(newEvent('fix-proposed'));
    const before = await getAllRaw('projectRecord');
    const fourth = await store.appendEvent(newEvent('fix-proposed'));
    expect(fourth.ok && fourth.value.seq).toBe(4);
    expect((await getAllRaw('projectRecord')).slice(0, 3)).toEqual(before);
  });

  it('calls put only on rememberedFixes, and only to move a choice', async () => {
    await store.readOrCreateInstallId();
    await store.appendEvent(newEvent('run-started'));
    expect((await store.proposeRememberedFix(fixInput())).ok).toBe(true);
    expect((await store.moveRememberedFix({ project: PROJECT, id: 'fix-1', to: 'active', by: 'person' })).ok).toBe(true);
    expect((await store.writeResultEvidence(testEvidence())).ok).toBe(true);
    expect((await store.writeRunBinding(binding())).ok).toBe(true);
    expect(calls.filter(call => call.endsWith('.put'))).toEqual(['rememberedFixes.put']);
    expect(calls.some(call => call.endsWith('.delete') || call.endsWith('.clear'))).toBe(false);
    expect(new Set(calls.filter(call => call.endsWith('.add')))).toEqual(new Set(['recordMeta.add', 'projectRecord.add', 'rememberedFixes.add', 'resultEvidence.add', 'runBindings.add']));
  });

  it('refuses an append once the record is full, and removes nothing', async () => {
    await putRaw('projectRecord', { ...PROJECT, seq: 500_000, type: 'fix-proposed', refId: null });
    expect(await store.appendEvent(newEvent('fix-proposed'))).toEqual({ ok: false, refusal: 'record-full' });
    expect(await getAllRaw('projectRecord')).toHaveLength(1);
  });

  it('never writes over a row it cannot read', async () => {
    const fixKey = { ...PROJECT, id: 'fix-1', v: 2 };
    await putRaw('rememberedFixes', fixKey);
    expect(await store.moveRememberedFix({ project: PROJECT, id: 'fix-1', to: 'active', by: 'person' })).toEqual({ ok: false, refusal: 'unreadable-row' });
    expect(await getAllRaw('rememberedFixes')).toEqual([fixKey]);

    const featureRow = { ...features(), v: 2 };
    await putRaw('photoFeatures', featureRow);
    expect(await store.putPhotoFeatures(features())).toEqual({ ok: false, refusal: 'unreadable-row' });
    expect(await getAllRaw('photoFeatures')).toEqual([featureRow]);

    const latestRow = { ...latest(), v: 2 };
    await putRaw('photoLatest', latestRow);
    expect(await store.putPhotoLatest(latest())).toEqual({ ok: false, refusal: 'unreadable-row' });
    expect(await getAllRaw('photoLatest')).toEqual([latestRow]);

    const metaRow = { key: 'install', v: 2, installId: 'c'.repeat(32), createdAt: 1 };
    await putRaw('recordMeta', metaRow);
    expect(await store.readOrCreateInstallId()).toEqual({ ok: false, refusal: 'unreadable-row' });
    expect(await store.appendEvent(newEvent('fix-proposed'))).toEqual({ ok: false, refusal: 'unreadable-row' });
    expect(await getAllRaw('recordMeta')).toEqual([metaRow]);
  });

  it('appends past an unreadable event and counts it on read', async () => {
    await putRaw('projectRecord', { ...EVENT_EXAMPLES['fix-proposed'], v: 2, seq: 1 });
    const appended = await store.appendEvent(newEvent('fix-proposed'));
    expect(appended.ok && appended.value.seq).toBe(2);
    const read = await store.readEvents(PROJECT);
    expect(read.unreadable).toBe(1);
    expect(read.rows.map(row => row.seq)).toEqual([2]);
  });

  it('writes evidence and run bindings once', async () => {
    expect((await store.writeResultEvidence(testEvidence())).ok).toBe(true);
    expect(await store.writeResultEvidence(testEvidence({ writtenAt: 99 }))).toEqual({ ok: false, refusal: 'already-written' });
    expect(await getAllRaw('resultEvidence')).toEqual([testEvidence()]);
    expect((await store.readResultEvidence(PROJECT, 'ref-1', 'method:job-1:0')).draft).toEqual(testEvidence());

    expect((await store.writeRunBinding(binding())).ok).toBe(true);
    expect(await store.writeRunBinding({ ...binding(), createdAt: 99 })).toEqual({ ok: false, refusal: 'already-written' });
    expect(await getAllRaw('runBindings')).toEqual([binding()]);
    expect(await store.readRunBinding('job-1')).toEqual({ row: binding(), unreadable: false });
  });

  it('writes a remembered choice and its event together, or neither', async () => {
    const proposed = await store.proposeRememberedFix(fixInput());
    expect(proposed.ok).toBe(true);
    expect((await store.readEventsOfType(PROJECT, 'fix-proposed')).rows).toHaveLength(1);

    await putRaw('projectRecord', { ...OTHER, seq: 500_000, type: 'fix-proposed', refId: null });
    expect(await store.proposeRememberedFix({ ...fixInput(), project: OTHER })).toEqual({ ok: false, refusal: 'record-full' });
    expect((await store.readRememberedFixes(OTHER)).rows).toEqual([]);
  });

  it('refuses a choice that may not be remembered', async () => {
    expect(await store.proposeRememberedFix({ ...fixInput(), scope: { kind: 'hold-reason', lookMethodId: 'look-1', reason: 'person-or-animal' } }))
      .toEqual({ ok: false, refusal: 'illegal-fix' });
  });

  it('moves a choice by the allowed actor only, changing only its state and time', async () => {
    await store.proposeRememberedFix(fixInput());
    const [before] = (await store.readRememberedFixes(PROJECT)).rows as RememberedFixV1[];
    const eventsBefore = (await store.readEvents(PROJECT)).rows.length;
    expect(await store.moveRememberedFix({ project: PROJECT, id: 'fix-1', to: 'lapsed', by: 'run', cause: 'reshoot' })).toEqual({ ok: false, refusal: 'illegal-move' });
    // The input type has no run activation; a caller that forces one through is still refused by the store.
    const runActivation = { project: PROJECT, id: 'fix-1', to: 'active', by: 'run' } as unknown as Parameters<ProjectRecordDb['moveRememberedFix']>[0];
    expect(await store.moveRememberedFix(runActivation)).toEqual({ ok: false, refusal: 'illegal-move' });
    expect((await store.readEvents(PROJECT)).rows).toHaveLength(eventsBefore);
    expect((await store.readRememberedFixes(PROJECT)).rows).toEqual([before]);

    const moved = await store.moveRememberedFix({ project: PROJECT, id: 'fix-1', to: 'active', by: 'person' });
    expect(moved.ok).toBe(true);
    const [after] = (await store.readRememberedFixes(PROJECT)).rows as RememberedFixV1[];
    expect({ ...after, state: before!.state, stateAt: before!.stateAt }).toEqual(before);
    expect(after!.state).toBe('active');
    expect((await store.readEventsOfType(PROJECT, 'fix-activated')).rows).toHaveLength(1);
    expect(await store.moveRememberedFix({ project: PROJECT, id: 'missing', to: 'active', by: 'person' })).toEqual({ ok: false, refusal: 'not-found' });
  });

  it('counts unreadable remembered choices toward the active cap', async () => {
    await store.proposeRememberedFix(fixInput());
    const newer = Array.from({ length: MAX_ACTIVE_REMEMBERED_FIXES }, (_, i) => ({ v: 2, ...PROJECT, id: `newer-${i}`, state: 'active' }));
    await putRawMany('rememberedFixes', newer);
    expect(await store.moveRememberedFix({ project: PROJECT, id: 'fix-1', to: 'active', by: 'person' })).toEqual({ ok: false, refusal: 'fixes-full' });
    expect((await store.readRememberedFixes(PROJECT)).rows.map(row => row.state)).toEqual(['proposed']);
  });

  it('says when a read stopped at its limit', async () => {
    for (let i = 0; i < 3; i += 1) await store.appendEvent(newEvent('fix-proposed'));
    expect((await store.readEvents(PROJECT, { limit: 2 })).truncated).toBe(true);
    expect((await store.readEvents(PROJECT, { limit: 3 })).truncated).toBe(false);
    expect((await store.readEvents(PROJECT)).truncated).toBe(false);
  });

  it('reads the unattended tick per folder and fails closed on an unreadable autonomy-set row', async () => {
    await store.appendEvent(newEvent('autonomy-set'));
    expect(await unattendedTurnedOn(store, PROJECT, H('f'))).toBe(true);
    expect(await unattendedTurnedOn(store, PROJECT, H('e'))).toBe(false);
    // A later row this build cannot read (here: a newer shape) could be an 'off', so the answer is false.
    await putRaw('projectRecord', { ...EVENT_EXAMPLES['autonomy-set'], v: 2, seq: 2, on: false });
    expect(await unattendedTurnedOn(store, PROJECT, H('f'))).toBe(false);
  });

  it('leaves a project-level event out of the photo index and reads one type in seq order', async () => {
    await store.appendEvent(newEvent('fix-proposed'));
    await store.appendEvent(newEvent('result-put-back'));
    await store.appendEvent(newEvent('fix-proposed', { fixId: 'fix-2' }));
    expect((await store.readEvents(PROJECT)).rows).toHaveLength(3);
    expect((await store.readEventsOfPhoto(PROJECT, 'ref-1')).rows.map(row => row.type)).toEqual(['result-put-back']);
    const ofType = (await store.readEventsOfType(PROJECT, 'fix-proposed')).rows;
    expect(ofType.map(row => row.seq)).toEqual([1, 3]);
    expect((await store.readEvents(PROJECT, { afterSeq: 1, limit: 1 })).rows.map(row => row.seq)).toEqual([2]);
  });

  it('passes the safety check for a valid row of every type, and refuses a forbidden key name', async () => {
    const fix: RememberedFixV1 = {
      v: 1, ...PROJECT, id: 'fix-1', scope: fixInput().scope, action: fixInput().action, actionDigest: await actionDigestOf(fixInput().scope, fixInput().action),
      origin: 'explicit', fromEventSeqs: [1, 2], state: 'proposed', createdAt: 1, stateAt: 1, appliesTo: 'photos-without-a-kept-result', confirmEachRun: false,
    };
    const rows: unknown[] = [...Object.values(EVENT_EXAMPLES), fix, testEvidence(), features(), latest(), binding(), { key: 'install', v: 1, installId: 'c'.repeat(32), createdAt: 1 }];
    for (const row of rows) expect(() => assertDurableAutomationMetadataSafe(row)).not.toThrow();
    const { outputDigest, ...rest } = testEvidence();
    expect(() => assertDurableAutomationMetadataSafe({ ...rest, outputPixelDigest: outputDigest })).toThrow();
  });

  it('makes the install id once and keeps it', async () => {
    const first = await store.readOrCreateInstallId();
    const second = await store.readOrCreateInstallId();
    expect(first.ok && RECORD_INSTALL_ID.test(first.value)).toBe(true);
    expect(second).toEqual(first);
    expect(await getAllRaw('recordMeta')).toHaveLength(1);
  });

  it('reads one run\'s evidence by job, both stages in ordinal order, and counts an unreadable row', async () => {
    const full = { stage: 'full-size' as const };
    for (const row of [
      testEvidence({ refId: 'ref-2', resultId: 'method:job-1:1', ordinal: 1, basis: { ...testBasis(), place: { ...PROJECT, refId: 'ref-2', replacementEpoch: 0 } }, ...full }),
      testEvidence({ refId: 'ref-2', resultId: 'method:job-1:1', ordinal: 1, basis: { ...testBasis(), place: { ...PROJECT, refId: 'ref-2', replacementEpoch: 0 } } }),
      testEvidence(),
      testEvidence({ ...full }),
      testEvidence({ jobId: 'job-2', resultId: 'method:job-2:0' }),
    ]) expect((await store.writeResultEvidence(row)).ok).toBe(true);
    await putRaw('resultEvidence', { ...testEvidence({ refId: 'ref-3', resultId: 'method:job-1:2', ordinal: 2 }), v: 2 });
    const read = await store.readResultEvidenceOfJob('job-1');
    expect(read.rows.map(r => `${r.ordinal}:${r.stage}`)).toEqual(['0:draft', '0:full-size', '1:draft', '1:full-size']);
    expect(read.unreadable).toBe(1);
    expect(read.truncated).toBe(false);
    expect((await store.readResultEvidenceOfJob('job-3')).rows).toEqual([]);
  });

  it('offers no way to delete, clear, remove or prune', () => {
    for (const key of Object.keys(store)) expect(key).not.toMatch(/delete|clear|remove|prune/i);
  });

  it('appendEvents writes rows identical to N single appends, in transactions of at most 250 rows', async () => {
    const total = MAX_APPEND_EVENTS_BATCH * 2 + 20;
    const events = Array.from({ length: total }, (_, index) =>
      newEvent('left-alone-decided', { refId: `photo-${index}`, count: total }));

    txCount = 0;
    const batchedSeqs: number[] = [];
    for (let offset = 0; offset < total; offset += MAX_APPEND_EVENTS_BATCH) {
      const batched = await store.appendEvents(events.slice(offset, offset + MAX_APPEND_EVENTS_BATCH));
      expect(batched.ok).toBe(true);
      batchedSeqs.push(...(batched.ok ? batched.value.map(row => row.seq) : []));
    }
    expect(batchedSeqs).toEqual(Array.from({ length: total }, (_, index) => index + 1));
    expect(txCount).toBe(3);
    expect(calls.some(call => call.endsWith('.put') || call.endsWith('.delete') || call.endsWith('.clear'))).toBe(false);
    expect(calls.filter(call => call === 'projectRecord.add')).toHaveLength(total);
    const batchedRows = await getAllRaw('projectRecord');
    const batchedMeta = await getAllRaw('recordMeta');

    // Run the exact same sequence through single appendEvent calls on a fresh database with the same clock and rng.
    const singleFactory = new IDBFactory();
    const singleName = `${name}-single`;
    const singleDb = new AutomationJobsDatabase({ databaseName: singleName, indexedDb: singleFactory });
    await singleDb.list();
    let singleClock = 100;
    let singleByte = 0;
    const singleStore = createProjectRecordDb(singleDb, {
      now: () => (singleClock += 1),
      keyRange: IDBKeyRange,
      randomBytes: length => Uint8Array.from({ length }, () => (singleByte += 17) & 0xff),
    });
    for (const event of events) {
      expect((await singleStore.appendEvent(event)).ok).toBe(true);
    }
    const readSingleRaw = async (storeName: string): Promise<unknown[]> => {
      const rawDb = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = singleFactory.open(singleName, AUTOMATION_JOBS_DB_VERSION);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const req = rawDb.transaction(storeName).objectStore(storeName).getAll();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      } finally { rawDb.close(); }
    };

    expect(batchedRows).toEqual(await readSingleRaw('projectRecord'));
    expect(batchedMeta).toEqual(await readSingleRaw('recordMeta'));
  });

  it('appendEvents is one transaction per call: a longer list throws and writes nothing', async () => {
    const events = Array.from({ length: MAX_APPEND_EVENTS_BATCH + 1 }, (_, index) => newEvent('left-alone-decided', { refId: `photo-${index}` }));
    txCount = 0;
    await expect(store.appendEvents(events)).rejects.toThrow(RangeError);
    expect(txCount).toBe(0);
    expect(await getAllRaw('projectRecord')).toEqual([]);
    const exact = await store.appendEvents(events.slice(0, MAX_APPEND_EVENTS_BATCH));
    expect(exact.ok && exact.value.at(-1)?.seq).toBe(MAX_APPEND_EVENTS_BATCH);
    expect(txCount).toBe(1);
  });

  it('two tabs appending batches and single rows at once never share a seq', async () => {
    const otherTab = createProjectRecordDb(new AutomationJobsDatabase({ databaseName: name, indexedDb: factory }), { now: () => 1, keyRange: IDBKeyRange });
    const batch = (prefix: string) => Array.from({ length: 40 }, (_, index) => newEvent('left-alone-decided', { refId: `${prefix}-${index}` }));
    const results = await Promise.all([
      store.appendEvents(batch('a')), otherTab.appendEvents(batch('b')),
      store.appendEvent(newEvent('fix-proposed')), otherTab.appendEvent(newEvent('fix-proposed')),
      otherTab.appendEvents(batch('c')),
    ]);
    expect(results.every(result => result.ok)).toBe(true);
    const seqs = (await store.readEvents(PROJECT)).rows.map(row => row.seq);
    expect(seqs).toEqual(Array.from({ length: 122 }, (_, index) => index + 1));
    // Each batch's rows are consecutive and in the order given.
    for (const result of results) {
      const rows = result.ok ? [result.value].flat() : [];
      expect(rows.map(row => row.seq)).toEqual(rows.map((_, index) => rows[0]!.seq + index));
    }
  });

  it('appendEvents handles empty input, unreadable rows, concurrent batches, and aborts a refused chunk cleanly', async () => {
    txCount = 0;
    expect(await store.appendEvents([])).toEqual({ ok: true, value: [] });
    expect(txCount).toBe(0);

    // Continues densely past an unreadable row.
    await putRaw('projectRecord', { ...EVENT_EXAMPLES['fix-proposed'], v: 2, seq: 1 });
    const [a, b] = await Promise.all([
      store.appendEvents([newEvent('fix-proposed', { fixId: 'a1' }), newEvent('fix-proposed', { fixId: 'a2' })]),
      store.appendEvents([newEvent('fix-proposed', { fixId: 'b1' }), newEvent('fix-proposed', { fixId: 'b2' })]),
    ]);
    expect(a.ok && b.ok).toBe(true);
    const seqs = [...(a.ok ? a.value : []), ...(b.ok ? b.value : [])].map(row => row.seq).sort((x, y) => x - y);
    expect(seqs).toEqual([2, 3, 4, 5]);

    // Refuses an unsafe or illegal row mid-chunk and aborts the whole chunk so nothing from it lands.
    const beforeCount = (await getAllRaw('projectRecord')).length;
    const illegal = { ...newEvent('fix-proposed'), fixId: '' } as unknown as NewRecordEvent;
    expect(await store.appendEvents([newEvent('fix-proposed', { fixId: 'ok-1' }), illegal])).toEqual({ ok: false, refusal: 'illegal-row' });
    expect(await getAllRaw('projectRecord')).toHaveLength(beforeCount);

    // Refuses when the chunk would exceed MAX_PROJECT_RECORD_EVENTS, aborting the whole chunk.
    await putRaw('projectRecord', { ...OTHER, seq: 499_999, type: 'fix-proposed', refId: null });
    expect(await store.appendEvents([newEvent('fix-proposed', OTHER), newEvent('fix-proposed', OTHER)])).toEqual({ ok: false, refusal: 'record-full' });
    expect((await store.readEvents(OTHER)).rows).toEqual([]);
  });
});

describe('projectRecordHandle', () => {
  afterEach(() => { resetProjectRecordHandleForTests(); vi.unstubAllGlobals(); });

  function memoryStorage(): Storage {
    const values = new Map<string, string>();
    return {
      get length() { return values.size; }, clear: () => values.clear(), getItem: key => values.get(key) ?? null,
      key: index => [...values.keys()][index] ?? null, removeItem: key => { values.delete(key); }, setItem: (key, value) => { values.set(key, value); },
    };
  }

  async function evidenceCount(database: AutomationJobsDatabase): Promise<number> {
    return database.transactProjectRecord(['resultEvidence'], 'readonly', tx => new Promise<number>((resolve, reject) => {
      const request = tx.objectStore('resultEvidence').count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));
  }

  it('makes one handle and drains queued removals the first time it is made', async () => {
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    const database = new AutomationJobsDatabase({ databaseName: 'record-handle', indexedDb: new IDBFactory() });
    await database.list();
    const project = { projectId: 'gone', projectCreatedAt: 1 };
    await database.transactProjectRecord(['resultEvidence'], 'readwrite', async tx => {
      tx.objectStore('resultEvidence').put({ ...project, refId: 'r', resultId: 'method:j:0', stage: 'draft', jobId: 'j', ordinal: 0 });
    });
    storage.setItem(RECORD_REMOVAL_PENDING_KEY, JSON.stringify([project, { projectId: 7 }]));

    const handle = projectRecord(database);
    expect(projectRecord(database)).toBe(handle);
    await vi.waitFor(async () => expect(await evidenceCount(database)).toBe(0));
    await vi.waitFor(() => expect(storage.getItem(RECORD_REMOVAL_PENDING_KEY)).toBeNull());
  });
});

describe('recordTwoTabs', () => {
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
});
