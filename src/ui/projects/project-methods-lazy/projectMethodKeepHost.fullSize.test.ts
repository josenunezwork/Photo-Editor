import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import { readProjectMethodPlan } from '@/lib/automation/project/jobs/projectMethodPlan';
import type { ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { startProjectRecordSession } from '@/ui/projects/useProjectRecord';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { ProjectMethodKeepWork, ProjectMethodKeepWorkResult } from './projectMethodKeep.worker';
import { onFullSizeResult, projectMethodKeepPorts, type ProjectMethodFullSizeResult } from './projectMethodKeepHost';

// The keep host tells the project record about each full-size result it is handed, without waiting and without
// letting a failing listener change what Keep receives.
const captured = vi.hoisted(() => ({
  getReviewRaster: null as null | ((work: ProjectMethodKeepWork) => Promise<unknown>),
  taken: null as unknown,
}));
vi.mock('./projectMethodKeepPool', async importOriginal => {
  const actual = await importOriginal<typeof import('./projectMethodKeepPool')>();
  return {
    ...actual,
    createProjectMethodKeepPool(...args: Parameters<typeof actual.createProjectMethodKeepPool>) {
      captured.getReviewRaster = args[5] as typeof captured.getReviewRaster;
      return { takeNext: async () => ({ index: 0, result: captured.taken }), release: () => undefined, dispose: () => undefined };
    },
  };
});

const receipt = { failures: [], checks: [], methodDigest: null, invocationDigest: null, catalogDigest: null, pixelDigest: null } as const;
const record = { id: 'method:method-job:0', jobId: 'method-job', ordinal: 0, receipt, reviewOverride: 'keep-size' };

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('OffscreenCanvas', class {});
  useLibraryStore.setState({ syncAuthorityReady: true, syncAuthorityAccountId: null, syncAuthorityByProjectId: {} });
  captured.getReviewRaster = null;
  captured.taken = null;
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function reviewRasterWith(listener: ((result: ProjectMethodFullSizeResult) => void) | null) {
  const s = await methodJobTestSetup();
  const job = (await s.database.loadItemWithJob('method-job', 0)).job!;
  const plan = await readProjectMethodPlan(job.plan);
  vi.spyOn(automationJobsDatabase, 'loadItemsWithJob').mockResolvedValue({
    job, items: new Map([[0, { methodResult: { payloadDigest: 'd'.repeat(64) } } as unknown as AutomationJobItem]]),
  });
  const take = vi.fn(async () => ({ kind: 'full' as const, record }));
  const off = listener ? onFullSizeResult(listener) : () => undefined;
  try {
    const prepared = projectMethodKeepPorts({} as CanvasActions).prepareKeep!('method-job', [0], s.project, plan, undefined,
      { take } as unknown as ProjectMethodReviewRasters);
    expect(prepared).not.toBeNull();
    const result = await captured.getReviewRaster!({ jobId: 'method-job', ordinal: 0 } as ProjectMethodKeepWork);
    prepared!.dispose();
    return result;
  } finally { off(); }
}

it('hands each full-size receipt to the record listener and returns the same raster to Keep', async () => {
  const told: ProjectMethodFullSizeResult[] = [];
  const result = await reviewRasterWith(result => { told.push(result); });
  expect(told).toEqual([{ jobId: 'method-job', ordinal: 0, receipt, reviewOverride: 'keep-size' }]);
  expect(result).toEqual(await reviewRasterWith(null));
});

it('gives Keep the same raster when the listener throws', async () => {
  const quiet = await reviewRasterWith(null);
  const result = await reviewRasterWith(() => { throw new Error('record store gone'); });
  expect(result).toEqual(quiet);
  expect(result).toMatchObject({ draftDigest: 'd'.repeat(64), record });
});

it('stops telling a listener once it is removed', async () => {
  const told: unknown[] = [];
  const off = onFullSizeResult(result => { told.push(result); });
  off();
  await reviewRasterWith(null);
  expect(told).toEqual([]);
});

it('gives Keep the same raster at once while the page\'s record session listens and its work never ends (bar G)', async () => {
  const quiet = await reviewRasterWith(null);
  const s = await methodJobTestSetup();
  const job = (await s.database.loadItemWithJob('method-job', 0)).job!;
  useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'succeeded' } as AutomationJobRecord] });
  const never = new Promise<never>(() => undefined);
  const record = { lookRunFactsFromScope: () => ({}), projectRecord: () => ({}), catchUpLookRunItem: vi.fn(() => never), catchUpLookRun: vi.fn(() => never) };
  const pieces = { record, jobs: {}, catalog: { LOCAL_METHOD_IMPLEMENTATION_DIGEST: 'x' }, head: {}, plan: {} };
  const session = startProjectRecordSession(() => s.project, 'method-job', () => undefined,
    (async () => pieces) as unknown as Parameters<typeof startProjectRecordSession>[3]);
  try {
    // The session registers itself with the keep host on a later task; its first record work then never ends.
    await vi.waitFor(async () => {
      await reviewRasterWith(null);
      expect(record.catchUpLookRunItem).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), 'method-job', 0,
        expect.objectContaining({ onlyWhenKept: true }));
    });
    // Keep after Keep still has its raster at once, the same as with no listener.
    for (let i = 0; i < 3; i += 1) {
      const started = performance.now();
      expect(await reviewRasterWith(null)).toEqual(quiet);
      expect(performance.now() - started).toBeLessThan(1_000);
    }
  } finally {
    session.stop();
    useAutomationJobsStore.setState({ jobs: [] });
  }
});

// A result the keep worker built itself carries the same facts in an optional field; the host tells the record and
// hands Keep the result without it.
const workerResult = { jobId: 'method-job', ordinal: 0, candidateId: 'method:method-job:0', payloadDigest: 'd'.repeat(64),
  snapshot: { casWrites: [] }, thumbnail: null } as unknown as ProjectMethodKeepWorkResult;
const workerFullSize = { receipt, reviewOverride: 'keep-size' } as unknown as NonNullable<ProjectMethodKeepWorkResult['fullSize']>;

async function takeWith(listener: ((result: ProjectMethodFullSizeResult) => void) | null, taken: ProjectMethodKeepWorkResult) {
  const s = await methodJobTestSetup();
  const plan = await readProjectMethodPlan((await s.database.loadItemWithJob('method-job', 0)).job!.plan);
  captured.taken = taken;
  const off = listener ? onFullSizeResult(listener) : () => undefined;
  try {
    const prepared = projectMethodKeepPorts({} as CanvasActions).prepareKeep!('method-job', [0], s.project, plan);
    expect(prepared).not.toBeNull();
    const started = performance.now();
    const next = await prepared!.takeNext(new Set([0]));
    const elapsed = performance.now() - started;
    prepared!.dispose();
    const { ref: _ref, ...rest } = next.result as NonNullable<typeof next.result>;
    return { index: next.index, result: rest, elapsed };
  } finally { off(); }
}

it('tells the record about a full-size result the keep worker made itself, and Keep gets the result an old message gave', async () => {
  const told: ProjectMethodFullSizeResult[] = [];
  const withField = await takeWith(result => { told.push(result); }, { ...workerResult, fullSize: workerFullSize });
  expect(told).toEqual([{ jobId: 'method-job', ordinal: 0, receipt, reviewOverride: 'keep-size' }]);
  expect(withField.result).not.toHaveProperty('fullSize');
  const oldMessage = await takeWith(result => { told.push(result); }, workerResult);
  expect(told).toHaveLength(1);
  expect(withField).toEqual({ ...oldMessage, elapsed: withField.elapsed });
  expect(withField.result).toMatchObject({ payloadDigest: 'd'.repeat(64), snapshot: { casWrites: [] } });
});

it('gives Keep the same worker result with a throwing, a never-settling or no listener', async () => {
  const quiet = await takeWith(null, { ...workerResult, fullSize: workerFullSize });
  const throwing = await takeWith(() => { throw new Error('record store gone'); }, { ...workerResult, fullSize: workerFullSize });
  const slow = await takeWith(() => new Promise<never>(() => undefined) as unknown as void, { ...workerResult, fullSize: workerFullSize });
  for (const run of [quiet, throwing, slow]) {
    expect(run.result).toEqual(quiet.result);
    expect(run.elapsed).toBeLessThan(1_000);
  }
});

it('tells nothing when the worker\'s answer names another photo than the one Keep asked for', async () => {
  const told: unknown[] = [];
  await takeWith(result => { told.push(result); }, { ...workerResult, ordinal: 1, fullSize: workerFullSize });
  await takeWith(result => { told.push(result); }, { ...workerResult, jobId: 'other-job', fullSize: workerFullSize });
  expect(told).toEqual([]);
});
