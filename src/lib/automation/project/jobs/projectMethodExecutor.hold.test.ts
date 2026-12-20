import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { StorageFullError, STORAGE_FULL_OPERATION } from '@/lib/platform/storageFullCopy';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { ProjectMethodBatchPool } from './projectMethodBatchPool';
import { AUTOMATION_JOBS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE } from './database';
import { runProjectMethodJob, type ProjectMethodExecutionPorts } from './projectMethodExecutor';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { realPreparedOutcome } from './projectMethodBatchWorker.testFixture';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const TOTAL_ID = 'method-candidate-storage-total-v1';
const LIMIT = 4 * 1024 ** 3;
const TOTAL = 8;
const FULL_AT = 3;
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

async function eightPhotos(now: () => number = () => 1_000) {
  const [sample] = await sampleTestSources(1);
  const extra = Array.from({ length: TOTAL - 3 }, (_, index) => ({ ...sample!, identity: `catalogue-photo-${index + 3}` }));
  const s = await methodJobTestSetup(now, false, extra);
  const skips = vi.spyOn(s.database, 'skipNextMethodItem');
  return { s, skips };
}

async function run(s: Setup, ports: Partial<ProjectMethodExecutionPorts> = {}) {
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, { readSource: s.publication.readSource, ...ports },
    async () => s.project, { assertActive() {} });
}

/** Photos 0..FULL_AT-1 fit. Before the next one, another run's results arrive and leave no room. */
function fillBeforeFullAt(s: Setup) {
  const stage = s.database.stageNextMethodItem.bind(s.database);
  const state = { ownBytes: 0, staged: [] as number[] };
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    state.staged.push(args[2].ordinal);
    if (args[2].ordinal === FULL_AT && !state.ownBytes) {
      state.ownBytes = (await s.database.load('method-job')).job!.batchSummary!.candidateStorageBytes!;
      await holdElsewhere(s, LIMIT - 1);
    }
    return stage(...args);
  });
  return state;
}

const statuses = async (s: Setup) => (await s.database.listItems('method-job')).items.map(item => item.status);
const heldStatuses = [...Array(FULL_AT).fill('succeeded'), ...Array(TOTAL - FULL_AT).fill('pending')];
const sourceReads = (s: Setup) => s.publication.readSource.mock.calls.map(call => call[1]);

it('records the hold the worker path returns on the paused job', async () => {
  const { s } = await eightPhotos(() => 7_000);
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.spyOn(ProjectMethodBatchPool.prototype, 'prepare').mockImplementation(async ordinal => {
    return realPreparedOutcome({ jobId: 'method-job', plan: (await s.database.load('method-job')).job!.plan, ordinal, source: s.sources[ordinal]! });
  });
  const stage = s.database.stageNextMethodItem.bind(s.database);
  let ownBytes = 0;
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    if (args[2].ordinal === FULL_AT && !ownBytes) {
      ownBytes = (await s.database.load('method-job')).job!.batchSummary!.candidateStorageBytes!;
      await holdElsewhere(s, LIMIT - 1);
    }
    return stage(...args);
  });
  const recorded = vi.spyOn(s.database, 'recordProjectMethodHold');
  const claims = vi.spyOn(s.database, 'beginItem');

  await run(s, { browserWorker: { ensureReadPermission: async () => false } });

  expect(claims).not.toHaveBeenCalled();
  expect(recorded).toHaveBeenCalledTimes(1);
  expect(ownBytes).toBeGreaterThan(0);
  const { job } = await s.database.load('method-job');
  expect(job).toMatchObject({ status: 'paused', control: { kind: 'none' }, batchSummary: { nextOrdinal: FULL_AT, resumeSafety: 'safe' } });
  expect(job!.methodHold).toEqual({ kind: 'storage-full', ordinal: FULL_AT, heldByOtherJobs: LIMIT - 1 - ownBytes,
    neededBytes: expect.any(Number), at: 7_000 });
  expect(job!.methodHold!.neededBytes).toBeGreaterThan(0);
  expect(await statuses(s)).toEqual(heldStatuses);
}, 60_000);

it('pauses the no-Worker path at the refused photo, records why, and reads no later photo', async () => {
  const { s, skips } = await eightPhotos(() => 7_000);
  const state = fillBeforeFullAt(s);
  const control = vi.spyOn(s.database, 'requestControl');

  await run(s);

  expect(control.mock.calls).toEqual([['method-job', 'pause', 'prepared-results-storage']]);
  expect(state.staged).toEqual([0, 1, 2, 3]);
  expect(skips).not.toHaveBeenCalled();
  expect(await statuses(s)).toEqual(heldStatuses);
  const heldByOtherJobs = LIMIT - 1 - state.ownBytes;
  const { job } = await s.database.load('method-job');
  expect(job).toMatchObject({ status: 'paused', lease: null, control: { kind: 'none' },
    batchSummary: { total: TOTAL, nextOrdinal: FULL_AT, processed: FULL_AT, skipped: 0, activeOrdinal: null, resumeSafety: 'safe' } });
  expect(job!.methodHold).toEqual({ kind: 'storage-full', ordinal: FULL_AT, heldByOtherJobs, neededBytes: expect.any(Number), at: 7_000 });
  expect(sourceReads(s)).toContain(s.sources[FULL_AT]!.identity);
  expect(sourceReads(s)).not.toContain(s.sources[FULL_AT + 1]!.identity);
  expect((await s.database.listEvents('method-job')).events.map(event => event.payload)).toContainEqual({ type: 'warning', message: COPY.storageLimit(heldByOtherJobs) });

  // Resume drops the hold; with room again the run continues from the refused photo and finishes every photo.
  await holdElsewhere(s, state.ownBytes);
  const resumed = await s.database.requestControl('method-job', 'resume', 'person');
  expect(resumed).toMatchObject({ status: 'updated', job: { status: 'queued' } });
  expect(resumed.status === 'updated' && 'methodHold' in resumed.job).toBe(false);
  await run(s);
  expect(state.staged).toEqual([0, 1, 2, 3, 3, 4, 5, 6, 7]);
  expect(await statuses(s)).toEqual(Array(TOTAL).fill('succeeded'));
  const finished = (await s.database.load('method-job')).job!;
  expect(finished).toMatchObject({ status: 'succeeded', batchSummary: { processed: TOTAL, skipped: 0 } });
  expect('methodHold' in finished).toBe(false);
  expect(skips).not.toHaveBeenCalled();
}, 60_000);

it('pauses the no-Worker path the same way when the device itself has no room', async () => {
  const { s, skips } = await eightPhotos();
  const stage = s.database.stageNextMethodItem.bind(s.database);
  const full = new StorageFullError(STORAGE_FULL_OPERATION.draft, 4_096);
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    if (args[2].ordinal === FULL_AT) throw full;
    return stage(...args);
  });

  await run(s);

  expect(skips).not.toHaveBeenCalled();
  expect(await statuses(s)).toEqual(heldStatuses);
  const { job } = await s.database.load('method-job');
  expect(job).toMatchObject({ status: 'paused', batchSummary: { nextOrdinal: FULL_AT, activeOrdinal: null, resumeSafety: 'safe' },
    methodHold: { kind: 'storage-full', ordinal: FULL_AT, heldByOtherJobs: null, neededBytes: 4_096 } });
  expect(sourceReads(s)).not.toContain(s.sources[FULL_AT + 1]!.identity);
}, 60_000);

it('fails with the storage error, leaving the photo pending, when the pause itself cannot be written', async () => {
  const { s, skips } = await eightPhotos();
  const stage = s.database.stageNextMethodItem.bind(s.database);
  const full = new StorageFullError(STORAGE_FULL_OPERATION.draft, 4_096);
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    if (args[2].ordinal === FULL_AT) throw full;
    return stage(...args);
  });
  vi.spyOn(s.database, 'requestControl').mockRejectedValue(new Error('The device is full.'));

  await expect(run(s)).rejects.toBe(full);

  expect(skips).not.toHaveBeenCalled();
  expect(await statuses(s)).toEqual(heldStatuses);
  expect((await s.database.load('method-job')).job).toMatchObject({ status: 'running',
    batchSummary: { nextOrdinal: FULL_AT, activeOrdinal: null, resumeSafety: 'safe' } });
}, 60_000);

it('recovers to a resumable run when the tab closes after the photo is released but before the pause is written', async () => {
  let now = 1_000;
  const { s } = await eightPhotos(() => now);
  const state = fillBeforeFullAt(s);
  const control = s.database.requestControl.bind(s.database);
  const crash = vi.spyOn(s.database, 'requestControl').mockRejectedValueOnce(new Error('tab closed'));

  await expect(run(s)).rejects.toThrow('tab closed');
  crash.mockImplementation(control);

  // On disk: a running job at a safe boundary, the refused photo pending again, no hold.
  expect(await statuses(s)).toEqual(heldStatuses);
  now += 200_000;
  expect(await s.database.recoverStaleRunning()).toMatchObject({ recovered: 1 });
  const recovered = (await s.database.load('method-job')).job!;
  expect(recovered).toMatchObject({ status: 'interrupted', batchSummary: { nextOrdinal: FULL_AT, activeOrdinal: null, resumeSafety: 'safe' } });
  expect('methodHold' in recovered).toBe(false);
  await holdElsewhere(s, state.ownBytes);
  expect(await s.database.requestControl('method-job', 'resume', 'person')).toMatchObject({ status: 'updated' });
  await run(s);
  expect(await statuses(s)).toEqual(Array(TOTAL).fill('succeeded'));
}, 60_000);

it('stays paused and resumable when only the note of the reason cannot be written', async () => {
  const { s } = await eightPhotos();
  const state = fillBeforeFullAt(s);
  vi.spyOn(s.database, 'recordProjectMethodHold').mockRejectedValue(new Error('The device is full.'));

  await run(s);

  const paused = (await s.database.load('method-job')).job!;
  expect(paused).toMatchObject({ status: 'paused', batchSummary: { nextOrdinal: FULL_AT, resumeSafety: 'safe' } });
  expect('methodHold' in paused).toBe(false);
  await holdElsewhere(s, state.ownBytes);
  expect(await s.database.requestControl('method-job', 'resume', 'person')).toMatchObject({ status: 'updated' });
  await run(s);
  expect(await statuses(s)).toEqual(Array(TOTAL).fill('succeeded'));
}, 60_000);

it('still skips on the no-Worker path a result too large for this run to ever store, and finishes', async () => {
  const { s, skips } = await eightPhotos();
  const stage = s.database.stageNextMethodItem.bind(s.database);
  const held = 1024 ** 3;
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    // Freeing every other run's results would still leave no room for a result of this size.
    if (args[2].ordinal === FULL_AT) return { status: 'storage-full', neededBytes: LIMIT, heldByOtherJobs: held };
    return stage(...args);
  });

  await run(s);

  expect(skips.mock.calls.map(call => call[2])).toEqual([FULL_AT]);
  const { items } = await s.database.listItems('method-job');
  expect(items.map(item => item.status)).toEqual(Array.from({ length: TOTAL }, (_, ordinal) => ordinal === FULL_AT ? 'skipped' : 'succeeded'));
  expect(items[FULL_AT]).toMatchObject({ needsCheck: true, skipReason: COPY.storageLimit(held) });
  const finished = (await s.database.load('method-job')).job!;
  expect(finished).toMatchObject({ status: 'succeeded', batchSummary: { skipped: 1 } });
  expect('methodHold' in finished).toBe(false);
}, 60_000);

it('ends the no-Worker path cancelled, with no warning and no hold, when a cancel was already waiting', async () => {
  const { s, skips } = await eightPhotos();
  const stage = s.database.stageNextMethodItem.bind(s.database);
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    if (args[2].ordinal !== FULL_AT) return stage(...args);
    await holdElsewhere(s, LIMIT - 1);
    const result = await stage(...args);
    expect(await s.database.requestControl('method-job', 'cancel', 'person')).toMatchObject({ status: 'updated' });
    return result;
  });

  await run(s);

  expect(skips).not.toHaveBeenCalled();
  const cancelled = (await s.database.load('method-job')).job!;
  expect(cancelled).toMatchObject({ status: 'cancelled', batchSummary: { nextOrdinal: FULL_AT } });
  expect('methodHold' in cancelled).toBe(false);
  expect((await s.database.listEvents('method-job')).events.filter(event => event.payload.type === 'warning')).toEqual([]);
  expect(await statuses(s)).toEqual(heldStatuses);
}, 60_000);

it('skips remaining photos without reading or preparing them on the no-Worker path once own results fill the limit', async () => {
  const { s, skips } = await eightPhotos();
  const stage = s.database.stageNextMethodItem.bind(s.database);
  const refused: number[] = [];
  const fillOwn = (bytes: number) => new Promise<void>((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction([AUTOMATION_JOBS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readwrite');
      const jobs = tx.objectStore(AUTOMATION_JOBS_STORE);
      const read = jobs.get('method-job');
      read.onsuccess = () => {
        const record = read.result as { batchSummary: { candidateStorageBytes: number } };
        jobs.put({ ...record, batchSummary: { ...record.batchSummary, candidateStorageBytes: bytes } });
        tx.objectStore(AUTOMATION_METHOD_CANDIDATES_STORE).put({ id: TOTAL_ID, bytes });
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    if (args[2].ordinal === FULL_AT) await fillOwn(LIMIT - 1);
    const result = await stage(...args);
    if (result.status === 'storage-full') refused.push(args[2].ordinal);
    return result;
  });

  await run(s);

  expect(refused).toEqual([FULL_AT]);
  expect(sourceReads(s)).toContain(s.sources[FULL_AT]!.identity);
  for (let ordinal = FULL_AT + 1; ordinal < TOTAL; ordinal++) {
    expect(sourceReads(s)).not.toContain(s.sources[ordinal]!.identity);
  }
  expect(skips.mock.calls.map(call => call[2])).toEqual(Array.from({ length: TOTAL - FULL_AT }, (_, index) => index + FULL_AT));
  const { items } = await s.database.listItems('method-job');
  expect(items.map(item => item.status)).toEqual([...Array(FULL_AT).fill('succeeded'), ...Array(TOTAL - FULL_AT).fill('skipped')]);
  for (const item of items.slice(FULL_AT)) expect(item).toMatchObject({ needsCheck: true, skipReason: COPY.storageLimit(0) });
  const finished = (await s.database.load('method-job')).job!;
  expect(finished).toMatchObject({ status: 'succeeded', batchSummary: { processed: FULL_AT, skipped: TOTAL - FULL_AT, nextOrdinal: TOTAL } });
  expect('methodHold' in finished).toBe(false);
}, 60_000);
