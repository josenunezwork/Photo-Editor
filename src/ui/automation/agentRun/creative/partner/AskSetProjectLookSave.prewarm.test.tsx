// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { methodSampleWitness, runMethodSampleTrial } from '@/lib/automation/generalImage/methodSampleProof';
import { sampleTestSources, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { runSampleTrialRequest, sampleTrialTransfers, type SampleTrialRequest } from '@/ui/projects/project-methods-lazy/projectMethodSampleTrial.worker';

/**
 * Every worker the page pool constructs. A worker's module load finishes only when the test calls `finishLoad` (or when a
 * trial is posted to a worker still loading, which then records `paidLoad`), so no assertion races a real timer.
 * `read` gates the dialog's photo read before its first trial; null keeps the timer-based read of `readMs`.
 */
const workers = vi.hoisted(() => ({
  made: [] as { terminated: boolean; trials: number; loaded: boolean; paidLoad: boolean; finishLoad: () => void }[],
  readMs: 5, readStarted: 0, read: null as Promise<void> | null,
}));
/** What the dialog's trial step does: `hold` never resolves (dialog closed before a trial), `run` runs one real trial. */
const trialStep = vi.hoisted(() => ({ mode: 'hold' as 'hold' | 'run', firstTrialMs: [] as number[], matched: [] as boolean[], workersAtTrial: [] as number[] }));

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  readonly record = { terminated: false, trials: 0, loaded: false, paidLoad: false, finishLoad: () => {} };
  private readonly ready: Promise<void>;
  constructor() {
    workers.made.push(this.record);
    this.ready = new Promise(resolve => { this.record.finishLoad = () => { this.record.loaded = true; resolve(); }; });
  }
  postMessage(message: SampleTrialRequest, transfer: Transferable[]) {
    this.record.trials++;
    // A trial posted to a worker that has not finished loading waits for the load: it pays it.
    if (!this.record.loaded) { this.record.paidLoad = true; this.record.finishLoad(); }
    const received = structuredClone(message, { transfer });
    void this.ready.then(() => runSampleTrialRequest(received)).then(reply => {
      const posted = structuredClone(reply, { transfer: 'trial' in reply ? sampleTrialTransfers(reply.trial) : [] });
      if (!this.record.terminated) this.onmessage?.(new MessageEvent('message', { data: posted }));
    });
  }
  terminate() { this.record.terminated = true; }
}

vi.mock('@/lib/automation/generalImage/methodLibrary', () => ({
  listProjectMethods: async () => ({ status: 'ready', fence: { incarnation: 'i' } }),
  saveProjectRecipeMethod: async () => ({ status: 'saved' }),
}));
vi.mock('@/lib/library/libraryDb', () => ({ readProjectIncarnationV1: async () => 'i' }));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', () => ({ readProjectMethodSource: async () => null }));
vi.mock('@/lib/platform/fsAccess', () => ({ ensureReadPermission: async () => true }));
vi.mock('@/ui/projects/project-methods-lazy/ProjectMethodComparison', () => ({
  ProjectMethodComparison: ({ title }: { title: string }) => <div>{title}</div>,
  prepareMethodComparison: () => null,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodBrandMarks', () => ({
  // Reading and decoding the samples before the first trial takes `readMs`; the prewarm loads the worker meanwhile.
  learnProjectBrandMarks: async () => {
    workers.readStarted++;
    if (workers.read) await workers.read;
    else await new Promise(resolve => setTimeout(resolve, workers.readMs));
    return { templates: [], photos: 0, distinctPhotos: 0 };
  },
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodBrowserSubject', () => ({ browserProjectMethodSubjectEvidence: {} }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodPreviewThumb', () => ({ rgbaPreviewDataUrl: () => null }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async () => {
  // The real prewarm and the real off-page trial, sharing the page pool the dialog warms.
  const client = await import('@/ui/projects/project-methods-lazy/projectMethodSampleTrialClient');
  return {
    acceptProjectSample: async () => true,
    proveProjectMethod: async () => null,
    prewarmProjectMethodSampleTrials: client.prewarmProjectMethodSampleTrials,
    tryProjectMethodOnSamples: async (_p: unknown, _v: unknown, _o: unknown, ids: string[], _r: unknown, _x: unknown, signal?: AbortSignal) => {
      if (trialStep.mode === 'hold') return new Promise(() => {});
      const version = await sampleTestVersion();
      const [source] = await sampleTestSources(1);
      const witness = (await methodSampleWitness('sample-0', source!))!;
      trialStep.workersAtTrial.push(workers.made.length);
      const started = performance.now();
      const trial = await client.runProjectMethodSampleTrial(version, witness, source!, {}, undefined, { ...(signal ? { signal } : {}) });
      trialStep.firstTrialMs.push(performance.now() - started);
      trialStep.matched.push(JSON.stringify(trial) === JSON.stringify(await runMethodSampleTrial(version, witness, source!)));
      return ids.map(refId => ({ refId, trial: { result: { status: 'checks-passed', candidate: {}, receipt: {} } } }));
    },
  };
});

import { SAMPLE_TRIAL_WORKER_IDLE_MS } from '@/ui/projects/project-methods-lazy/projectMethodSampleTrialClient';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import AskSetProjectLookSave from './AskSetProjectLookSave';
import { ASK_SET_PROJECT_LOOK_COPY as COPY } from './askSetProjectLookCopy';

beforeEach(() => { vi.stubGlobal('Worker', FakeWorker); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); workers.read = null; });

const doc = (id: string) => ({ id, title: id, addedAt: 1, thumbnail: null, layerCount: 1, width: 8, height: 8,
  source: { kind: 'snapshot' as const, tileDocumentId: id } });
function open() {
  const photos = ['a', 'b', 'c'].map(doc);
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: photos } as unknown as LibraryProject;
  return render(<TooltipProvider><AskSetProjectLookSave onClose={() => {}} onSaved={() => {}} offer={{
    project, samples: photos.map(photo => ({ photo })), isCurrent: () => true,
    settings: { name: 'Look', request: 'r', margin: 0.1, background: '#ffffff', shadow: 'keep', size: { width: 32, height: 32 } },
  }} /></TooltipProvider>);
}

// Runs first: the page pool is module state, and this test leaves it empty for the next one.
it('opening warms one worker; closing before any trial lets the idle timer close it', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  trialStep.mode = 'hold';
  const view = open();
  expect(workers.made).toHaveLength(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(workers.made).toHaveLength(1);
  view.unmount();
  await vi.advanceTimersByTimeAsync(SAMPLE_TRIAL_WORKER_IDLE_MS - 1);
  expect(workers.made[0]!.terminated).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(workers.made[0]!.terminated).toBe(true);
  expect(workers.made[0]!.trials).toBe(0);
});

// Ordering, not wall-clock: the photo read is held open until the warm worker has finished loading, so the test asserts
// what the product promises (worker made before the trial asks, no second worker, the trial never waits on a load)
// identically on an idle or a loaded machine.
it('the first trial after opening reuses the warm worker and skips its load', async () => {
  workers.made.length = 0;
  workers.readStarted = 0;
  let finishRead = () => {};
  workers.read = new Promise<void>(resolve => { finishRead = resolve; });
  trialStep.mode = 'run';
  open();
  // The dialog is reading its photos and has not asked for a trial yet; the prewarm has already made the worker.
  await waitFor(() => expect(workers.readStarted).toBe(1));
  await waitFor(() => expect(workers.made).toHaveLength(1), { timeout: 1_000 });
  expect(trialStep.workersAtTrial).toEqual([]);
  expect(workers.made[0]!.trials).toBe(0);
  // The warm worker finishes loading while the photos are still being read; then the read completes and the trial runs.
  workers.made[0]!.finishLoad();
  finishRead();
  const accept = await screen.findByRole<HTMLButtonElement>('button', { name: COPY.acceptAndSave });
  await waitFor(() => expect(accept.getAttribute('aria-disabled')).toBe('false'), { timeout: 5_000 });
  // The worker existed before the trial asked for one, the trial created no other, and it did not wait on a load.
  expect(trialStep.workersAtTrial).toEqual([1]);
  expect(workers.made).toHaveLength(1);
  expect(workers.made[0]!.trials).toBe(1);
  expect(workers.made[0]!.paidLoad).toBe(false);
  expect(trialStep.matched).toEqual([true]);
  console.info(`[ask-look prewarm] first trial ms after open: ${trialStep.firstTrialMs[0]!.toFixed(1)} (worker load finished before the photo read; no load paid)`);
});
