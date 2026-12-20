import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { StorageFullError, STORAGE_FULL_OPERATION } from '@/lib/platform/storageFullCopy';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { ProjectMethodBatchPool } from './projectMethodBatchPool';
import { applyProjectMethodItems } from './projectMethodApplyParallel';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { encodeStoredCandidate } from './projectMethodCandidateCodec';
import { AUTOMATION_JOBS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE } from './database';
import { isProjectMethodStorageLimitReason, PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { projectMethodTargetHead, readProjectMethodPlan } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { projectMethodSource } from './projectMethodTypes';

vi.mock('./projectMethodCandidateCodec', async importOriginal => {
  const actual = await importOriginal<typeof import('./projectMethodCandidateCodec')>();
  return { ...actual, encodeStoredCandidate: vi.fn(actual.encodeStoredCandidate) };
});
const encode = vi.mocked(encodeStoredCandidate);

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); encode.mockClear(); });

const TOTAL_ID = 'method-candidate-storage-total-v1';
const LIMIT = 4 * 1024 ** 3;
const TOTAL = 20;
const FULL_AT = 5;
type Setup = Awaited<ReturnType<typeof methodJobTestSetup>>;

/** Stands in for other runs of the project that already hold prepared results. */
function holdElsewhere(s: Setup, bytes: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(AUTOMATION_METHOD_CANDIDATES_STORE, 'readwrite');
      tx.objectStore(AUTOMATION_METHOD_CANDIDATES_STORE).put({ id: TOTAL_ID, bytes });
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

async function twentyPhotos(workerEncodes = false) {
  const [sample] = await sampleTestSources(1);
  const extra = Array.from({ length: TOTAL - 3 }, (_, index) => ({ ...sample!, identity: `catalogue-photo-${index + 3}` }));
  const s = await methodJobTestSetup(() => 1_000, false, extra);
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  const prepared: number[] = [];
  vi.spyOn(ProjectMethodBatchPool.prototype, 'prepare').mockImplementation(async ordinal => {
    prepared.push(ordinal);
    const { job } = await s.database.load('method-job');
    const target = job!.plan.projectMethod!.targets[ordinal]!;
    const result = await prepareProjectMethodItem({ source: s.sources[ordinal]!, expected: projectMethodSource(target),
      definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
    if (result.kind !== 'passed') throw new Error('Expected a candidate.');
    const record = await createMethodCandidateRecord('method-job', ordinal, result.result, undefined, projectMethodTargetHead(target));
    // The worker compresses its record and the reply's structured clone carries the row.
    return workerEncodes ? { kind: 'candidate', record, stored: structuredClone(await encodeStoredCandidate(record)) } : { kind: 'candidate', record };
  });
  const skips = vi.spyOn(s.database, 'skipNextMethodItem');
  return { s, prepared, skips };
}

async function run(s: Setup) {
  const claim = await s.database.claim('method-job', 'tab', 100_000);
  if (claim.status !== 'claimed') throw new Error('Missing method job');
  return applyProjectMethodItems({
    parsed: await readProjectMethodPlan(claim.job.plan), job: claim.job, fence: claim.fence, database: s.database,
    readProject: async () => s.project, browserWorker: { ensureReadPermission: async () => false },
    capabilitySessions: new Map(), effectiveMarkSet: null, photoSetDigest: '0'.repeat(64), markCheckError: null,
    guard: { assertActive: () => undefined },
  });
}

async function expectHeldAtFive(s: Setup, staged: readonly number[], skips: { mock: { calls: unknown[] } }) {
  expect(staged).toEqual([0, 1, 2, 3, 4, 5]);
  expect(skips.mock.calls).toEqual([]);
  const { items } = await s.database.listItems('method-job');
  expect(items.map(item => item.status)).toEqual([...Array(FULL_AT).fill('succeeded'), ...Array(TOTAL - FULL_AT).fill('pending')]);
  expect(items.filter(item => item.status === 'skipped' || isProjectMethodStorageLimitReason(item.skipReason))).toEqual([]);
  expect((await s.database.load('method-job')).job).toMatchObject({ status: 'paused', lease: null, control: { kind: 'none' },
    batchSummary: { total: TOTAL, nextOrdinal: FULL_AT, processed: FULL_AT, skipped: 0, activeOrdinal: null, resumeSafety: 'safe' } });
}

it('pauses at the first photo the prepared-results limit refuses and leaves it and every later photo pending', async () => {
  const { s, skips } = await twentyPhotos();
  const staged: number[] = [];
  const stage = s.database.stageNextMethodItem.bind(s.database);
  let ownBytes = 0;
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    staged.push(args[2].ordinal);
    // Five photos fit. Before the sixth, another run's results arrive and leave no room.
    if (args[2].ordinal === FULL_AT && !ownBytes) {
      ownBytes = (await s.database.load('method-job')).job!.batchSummary!.candidateStorageBytes!;
      await holdElsewhere(s, LIMIT - 1);
    }
    return stage(...args);
  });

  const outcome = await run(s);

  const heldByOtherJobs = LIMIT - 1 - ownBytes;
  expect(ownBytes).toBeGreaterThan(0);
  expect(outcome).toEqual({ stopped: true, markCheckError: null, hold: {
    kind: 'storage-full', ordinal: FULL_AT, reason: COPY.storageLimit(heldByOtherJobs), heldByOtherJobs, neededBytes: expect.any(Number),
  } });
  expect(outcome.hold!.reason).toBe('Not enough room for prepared results on this device. Results from other runs are using 4.0 GB.');
  await expectHeldAtFive(s, staged, skips);
  const { events } = await s.database.listEvents('method-job');
  expect(events.map(event => event.payload)).toContainEqual({ type: 'warning', message: outcome.hold!.reason });

  // With room again, Resume continues from the refused photo and no photo was lost to the pause.
  await holdElsewhere(s, ownBytes);
  expect(await s.database.requestControl('method-job', 'resume', 'person')).toMatchObject({ status: 'updated' });
  expect(await run(s)).toEqual({ stopped: false, markCheckError: null });
  expect(staged).toEqual([0, 1, 2, 3, 4, 5, ...Array.from({ length: TOTAL - FULL_AT }, (_, index) => index + FULL_AT)]);
  expect((await s.database.listItems('method-job')).items.map(item => item.status)).toEqual(Array(TOTAL).fill('succeeded'));
  expect(skips.mock.calls).toEqual([]);
}, 60_000);

it('pauses the same way when the device itself has no room for the photo', async () => {
  const { s, skips } = await twentyPhotos();
  const staged: number[] = [];
  const stage = s.database.stageNextMethodItem.bind(s.database);
  const full = new StorageFullError(STORAGE_FULL_OPERATION.draft, 4_096);
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    staged.push(args[2].ordinal);
    if (args[2].ordinal === FULL_AT) throw full;
    return stage(...args);
  });

  expect(await run(s)).toEqual({ stopped: true, markCheckError: null, hold: {
    kind: 'storage-full', ordinal: FULL_AT, reason: full.message, heldByOtherJobs: null, neededBytes: 4_096,
  } });
  await expectHeldAtFive(s, staged, skips);
}, 60_000);

it('fails with the storage error when the pause itself cannot be written', async () => {
  const { s, skips } = await twentyPhotos();
  const stage = s.database.stageNextMethodItem.bind(s.database);
  const full = new StorageFullError(STORAGE_FULL_OPERATION.draft, 4_096);
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    if (args[2].ordinal === FULL_AT) throw full;
    return stage(...args);
  });
  vi.spyOn(s.database, 'requestControl').mockRejectedValue(new Error('The device is full.'));

  await expect(run(s)).rejects.toBe(full);

  expect(skips.mock.calls).toEqual([]);
  expect((await s.database.listItems('method-job')).items.map(item => item.status))
    .toEqual([...Array(FULL_AT).fill('succeeded'), ...Array(TOTAL - FULL_AT).fill('pending')]);
}, 60_000);

/** Makes this run's own earlier results account for `ownBytes`, and total stored bytes account for `totalBytes`. */
function fillWithOwnResults(s: Setup, ownBytes: number, totalBytes = ownBytes): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction([AUTOMATION_JOBS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readwrite');
      const jobs = tx.objectStore(AUTOMATION_JOBS_STORE);
      const read = jobs.get('method-job');
      read.onsuccess = () => {
        const record = read.result as { batchSummary: { candidateStorageBytes: number } };
        jobs.put({ ...record, batchSummary: { ...record.batchSummary, candidateStorageBytes: ownBytes } });
        tx.objectStore(AUTOMATION_METHOD_CANDIDATES_STORE).put({ id: TOTAL_ID, bytes: totalBytes });
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

it('skips remaining photos without preparing them once the run has filled the limit with its own results', async () => {
  const { s, prepared, skips } = await twentyPhotos();
  const stage = s.database.stageNextMethodItem.bind(s.database);
  const refused: unknown[] = [];
  let preparedAtRefusal = null as number | null;
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    if (args[2].ordinal === FULL_AT) await fillWithOwnResults(s, LIMIT - 1);
    const result = await stage(...args);
    if (result.status === 'storage-full') {
      refused.push(result.heldByOtherJobs);
      if (preparedAtRefusal === null) preparedAtRefusal = prepared.length;
    }
    return result;
  });

  expect(await run(s)).toEqual({ stopped: false, markCheckError: null });

  expect(refused).toEqual([0]);
  expect(preparedAtRefusal).not.toBeNull();
  expect(prepared.slice(preparedAtRefusal!)).toEqual([]);
  expect(prepared.length).toBeLessThan(TOTAL);
  expect(skips.mock.calls.map(call => call[2])).toEqual(Array.from({ length: TOTAL - FULL_AT }, (_, index) => index + FULL_AT));
  const { items } = await s.database.listItems('method-job');
  expect(items.map(item => item.status)).toEqual([...Array(FULL_AT).fill('succeeded'), ...Array(TOTAL - FULL_AT).fill('skipped')]);
  for (const item of items.slice(FULL_AT)) expect(item).toMatchObject({ needsCheck: true, skipReason: COPY.storageLimit(0) });
  expect((await s.database.load('method-job')).job).toMatchObject({ status: 'running', control: { kind: 'none' },
    batchSummary: { nextOrdinal: TOTAL, skipped: TOTAL - FULL_AT } });
  expect((await s.database.listEvents('method-job')).events.filter(event => event.payload.type === 'warning')).toEqual([]);
}, 60_000);

it('stops preparing remaining photos when own bytes plus needed exceed the limit even while another run holds a small share', async () => {
  const { s, prepared, skips } = await twentyPhotos();
  const stage = s.database.stageNextMethodItem.bind(s.database);
  const held = 100;
  const refused: unknown[] = [];
  let preparedAtRefusal = null as number | null;
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    // Own bytes leave 101 bytes; another run holds 100 bytes. Freeing the other run would still not fit this photo.
    if (args[2].ordinal === FULL_AT) await fillWithOwnResults(s, LIMIT - 101, LIMIT - 1);
    const result = await stage(...args);
    if (result.status === 'storage-full') {
      refused.push(result.heldByOtherJobs);
      if (preparedAtRefusal === null) preparedAtRefusal = prepared.length;
    }
    return result;
  });

  expect(await run(s)).toEqual({ stopped: false, markCheckError: null });

  expect(refused).toEqual([held]);
  expect(preparedAtRefusal).not.toBeNull();
  expect(prepared.slice(preparedAtRefusal!)).toEqual([]);
  expect(skips.mock.calls.map(call => call[2])).toEqual(Array.from({ length: TOTAL - FULL_AT }, (_, index) => index + FULL_AT));
  const { items } = await s.database.listItems('method-job');
  expect(items.map(item => item.status)).toEqual([...Array(FULL_AT).fill('succeeded'), ...Array(TOTAL - FULL_AT).fill('skipped')]);
  for (const item of items.slice(FULL_AT)) expect(item).toMatchObject({ needsCheck: true, skipReason: COPY.storageLimit(held) });
}, 60_000);

/** Every stored candidate row's id, without the running total. */
function candidateIds(s: Setup): Promise<IDBValidKey[]> {
  return new Promise((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const read = db.transaction(AUTOMATION_METHOD_CANDIDATES_STORE, 'readonly').objectStore(AUTOMATION_METHOD_CANDIDATES_STORE).getAllKeys();
      read.onsuccess = () => { db.close(); resolve(read.result.filter(key => key !== TOTAL_ID)); };
      read.onerror = () => { db.close(); reject(read.error); };
    };
  });
}

it('deletes nothing when it skips on its own limit, and a run paused mid-skip prepares the rest once there is room', async () => {
  const { s, prepared, skips } = await twentyPhotos();
  const stage = s.database.stageNextMethodItem.bind(s.database);
  // `skips` already spies on the instance; call the class's own method underneath it.
  const skip = (Object.getPrototypeOf(s.database) as typeof s.database).skipNextMethodItem.bind(s.database);
  const PAUSE_AT = FULL_AT + 3;
  let realOwn = 0;
  let preparedAtRefusal = null as number | null;
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    if (args[2].ordinal === FULL_AT && !realOwn) {
      realOwn = (await s.database.load('method-job')).job!.batchSummary!.candidateStorageBytes!;
      await fillWithOwnResults(s, LIMIT - 1);
    }
    const result = await stage(...args);
    if (result.status === 'storage-full') preparedAtRefusal ??= prepared.length;
    return result;
  });
  skips.mockImplementation(async (...args) => {
    // The person pauses while the run is skipping the photos it never prepared.
    if (args[2] === PAUSE_AT) expect(await s.database.requestControl('method-job', 'pause', 'person')).toMatchObject({ status: 'updated' });
    return skip(...args);
  });

  expect(await run(s)).toEqual({ stopped: true, markCheckError: null });

  expect(prepared.slice(preparedAtRefusal!)).toEqual([]);
  const preparedBeforeResume = prepared.length;
  // Skipped rows carry only the storage reason: no failure, so they group as "no room left" and Run again takes exactly them.
  expect(skips.mock.calls.map(call => [call[2], call[3], call[4]])).toEqual(
    Array.from({ length: PAUSE_AT - FULL_AT + 1 }, (_, index) => [FULL_AT + index, COPY.storageLimit(0), undefined]));
  let { items } = await s.database.listItems('method-job');
  expect(items.map(item => item.status)).toEqual([...Array(FULL_AT).fill('succeeded'),
    ...Array(PAUSE_AT - FULL_AT).fill('skipped'), ...Array(TOTAL - PAUSE_AT).fill('pending')]);
  expect(items.filter(item => item.status === 'skipped').every(item => isProjectMethodStorageLimitReason(item.skipReason)
    && item.needsCheck === true && item.methodFailureJson === undefined)).toBe(true);
  expect((await s.database.load('method-job')).job).toMatchObject({ status: 'paused', batchSummary: { nextOrdinal: PAUSE_AT } });
  // Nothing stored was removed: every photo prepared before the limit keeps its candidate.
  expect(await candidateIds(s)).toHaveLength(FULL_AT);

  // Room again (stand-in for freeing results); Resume prepares and stores every photo still pending.
  await fillWithOwnResults(s, realOwn);
  expect(await s.database.requestControl('method-job', 'resume', 'person')).toMatchObject({ status: 'updated' });
  expect(await run(s)).toEqual({ stopped: false, markCheckError: null });
  expect(prepared.slice(preparedBeforeResume)).toEqual(Array.from({ length: TOTAL - PAUSE_AT }, (_, index) => PAUSE_AT + index));
  ({ items } = await s.database.listItems('method-job'));
  expect(items.map(item => item.status)).toEqual([...Array(FULL_AT).fill('succeeded'),
    ...Array(PAUSE_AT - FULL_AT).fill('skipped'), ...Array(TOTAL - PAUSE_AT).fill('succeeded')]);
  expect(await candidateIds(s)).toHaveLength(FULL_AT + TOTAL - PAUSE_AT);
}, 60_000);

it('skips only a result too large for this run to ever store, even while other runs hold results', async () => {
  const { s, skips } = await twentyPhotos();
  const stage = s.database.stageNextMethodItem.bind(s.database);
  const held = 1024 ** 3;
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    // Freeing every other run's results would still leave no room for a result of this size.
    if (args[2].ordinal === FULL_AT) return { status: 'storage-full', neededBytes: LIMIT, heldByOtherJobs: held };
    return stage(...args);
  });

  expect(await run(s)).toEqual({ stopped: false, markCheckError: null });

  expect(skips.mock.calls.map(call => call[2])).toEqual([FULL_AT]);
  const { items } = await s.database.listItems('method-job');
  expect(items.map(item => item.status)).toEqual(Array.from({ length: TOTAL }, (_, ordinal) => ordinal === FULL_AT ? 'skipped' : 'succeeded'));
  expect(items[FULL_AT]).toMatchObject({ needsCheck: true, skipReason: COPY.storageLimit(held) });
  expect((await s.database.load('method-job')).job).toMatchObject({ status: 'running', batchSummary: { nextOrdinal: TOTAL, skipped: 1 } });
}, 60_000);

it('ends cancelled, with no storage warning and no hold, when a cancel was already waiting', async () => {
  const { s, skips } = await twentyPhotos();
  const stage = s.database.stageNextMethodItem.bind(s.database);
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    if (args[2].ordinal !== FULL_AT) return stage(...args);
    await holdElsewhere(s, LIMIT - 1);
    const result = await stage(...args);
    // The person cancels while the refused photo is still being settled.
    expect(await s.database.requestControl('method-job', 'cancel', 'person')).toMatchObject({ status: 'updated' });
    return result;
  });

  expect(await run(s)).toEqual({ stopped: true, markCheckError: null });

  expect(skips.mock.calls).toEqual([]);
  expect((await s.database.load('method-job')).job).toMatchObject({ status: 'cancelled', batchSummary: { nextOrdinal: FULL_AT } });
  expect((await s.database.listEvents('method-job')).events.filter(event => event.payload.type === 'warning')).toEqual([]);
  expect((await s.database.listItems('method-job')).items.map(item => item.status))
    .toEqual([...Array(FULL_AT).fill('succeeded'), ...Array(TOTAL - FULL_AT).fill('pending')]);
}, 60_000);

it('skips a photo whose result cannot be compressed while staging, without leaving the run uncertain', async () => {
  const { s, skips } = await twentyPhotos();
  const uncertain = vi.spyOn(s.database, 'markItemUncertain');
  const stage = s.database.stageNextMethodItem.bind(s.database);
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    if (args[2].ordinal === FULL_AT) encode.mockRejectedValueOnce(new Error('Could not compress a prepared result.'));
    return stage(...args);
  });

  expect(await run(s)).toEqual({ stopped: false, markCheckError: null });

  expect(uncertain).not.toHaveBeenCalled();
  expect(skips.mock.calls.map(call => [call[2], call[3]])).toEqual([[FULL_AT, COPY.storageRefused]]);
  const { items } = await s.database.listItems('method-job');
  expect(items.map(item => item.status)).toEqual(Array.from({ length: TOTAL }, (_, ordinal) => ordinal === FULL_AT ? 'skipped' : 'succeeded'));
  expect((await s.database.load('method-job')).job).toMatchObject({ status: 'running',
    batchSummary: { nextOrdinal: TOTAL, skipped: 1, resumeSafety: 'safe' } });
}, 60_000);

it('stores the rows the workers compressed without compressing them again on the main thread', async () => {
  const { s, skips } = await twentyPhotos(true);

  expect(await run(s)).toEqual({ stopped: false, markCheckError: null });

  // One compression per photo, all in the stand-in worker; staging adopting each row adds none.
  expect(encode).toHaveBeenCalledTimes(TOTAL);
  expect(skips.mock.calls).toEqual([]);
  const { items } = await s.database.listItems('method-job');
  expect(items.map(item => item.status)).toEqual(Array(TOTAL).fill('succeeded'));
  for (const item of items.slice(0, 3)) {
    const read = await s.database.readMethodCandidate('method-job', item.ordinal);
    expect(read?.payloadDigest).toBe(item.methodResult!.payloadDigest);
    expect(item.methodResult!.storageBytes).toBe((await encodeStoredCandidate(read!)).storedBytes);
  }
}, 60_000);
