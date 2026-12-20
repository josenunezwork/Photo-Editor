import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectMethodMaterialization } from '@/lib/automation/project/jobs/projectMethodCandidate';
import type { ProjectMethodCandidateRecord } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobPlan, AutomationJobRecord } from '@/lib/automation/project/jobs/types';

const validate = vi.hoisted(() => vi.fn(async (_plan: unknown, _record: unknown) => true));
const mainThreadMaterialize = vi.hoisted(() => vi.fn());
vi.mock('@/lib/automation/project/jobs/projectMethodCandidate', () => ({
  validateMethodCandidate: validate,
  materializeProjectMethodCandidate: mainThreadMaterialize,
}));

const { FULL_SIZE_PASS_WAIT_MS, createFullSizePassPorts, fullSizePassConcurrency, fullSizePassState, startFullSizePass, subscribeFullSizePass } = await import('./projectMethodFullSizePass');
const { projectMethodKeepPoolLimits, projectMethodKeepWorkingBytes } = await import('./projectMethodKeepPool');
type Ports = import('./projectMethodFullSizePass').FullSizePassPorts;

let nextJob = 0;
function fakeJob(count: number, overrides: Partial<{ status: string; reviewDrafts: boolean }> = {}) {
  const id = `fullsize-job-${++nextJob}`;
  const targets = Array.from({ length: count }, (_, ordinal) => ({ documentRefId: `ref-${ordinal}` }));
  return {
    id, status: overrides.status ?? 'succeeded',
    plan: { projectMethod: { targets, ...(overrides.reviewDrafts === false ? {} : { reviewDrafts: true }) } },
  } as unknown as AutomationJobRecord;
}

function draft(jobId: string, ordinal: number, deferred = true): ProjectMethodCandidateRecord {
  return {
    id: `candidate-${ordinal}`, jobId, ordinal, payloadDigest: `digest-${ordinal}`,
    candidate: deferred ? { deferredRaster: {} } : {},
    nativePixels: deferred ? null : { rgba: new Uint8Array(4) },
    receipt: { planDigest: 'plan', failures: [] },
  } as unknown as ProjectMethodCandidateRecord;
}

const full = (record: ProjectMethodCandidateRecord, planDigest = 'plan'): ProjectMethodMaterialization => ({
  kind: 'full',
  record: { ...record, candidate: {}, nativePixels: { rgba: new Uint8Array(1536 * 1536 * 4) }, receipt: { ...record.receipt, planDigest } },
} as unknown as ProjectMethodMaterialization);

const needsCheck = (ordinal: number): ProjectMethodMaterialization =>
  ({ kind: 'needs-check', receipt: { planDigest: 'plan', failures: [`failure-${ordinal}`] } } as unknown as ProjectMethodMaterialization);

function ports(job: AutomationJobRecord, overrides: Partial<Ports> = {}) {
  const base = {
    readDraft: vi.fn(async (jobId: string, ordinal: number) => draft(jobId, ordinal)),
    materialize: vi.fn(async (_plan: AutomationJobPlan, record: ProjectMethodCandidateRecord, _signal: AbortSignal) => full(record)),
    recordPassed: vi.fn<Ports['recordPassed']>(async () => undefined),
    recordFailed: vi.fn<Ports['recordFailed']>(async () => true),
    measuredBefore: vi.fn<Ports['measuredBefore']>(async () => new Set<number>()),
    mayWork: vi.fn<Ports['mayWork']>(() => true),
  };
  void job;
  return { ...base, ...overrides } as typeof base;
}

const ordinals = (n: number) => Array.from({ length: n }, (_, i) => i);
const finished = (jobId: string) => vi.waitFor(() => expect(fullSizePassState(jobId)?.working).toBe(false));

afterEach(() => {
  vi.useRealTimers();
  validate.mockReset();
  validate.mockImplementation(async () => true);
});

describe('startFullSizePass', () => {
  it('counts eight passed and two failed out of ten, recording each through its own port', async () => {
    const job = fakeJob(10);
    const p = ports(job, {
      materialize: vi.fn(async (_plan, record) => record.ordinal === 3 || record.ordinal === 7 ? needsCheck(record.ordinal) : full(record)),
    });
    startFullSizePass(job, ordinals(10), p);
    await finished(job.id);
    const state = fullSizePassState(job.id)!;
    expect([...state.passed].sort((a, b) => a - b)).toEqual([0, 1, 2, 4, 5, 6, 8, 9]);
    expect(state).toMatchObject({ failed: 2, failedOrdinals: new Set([3, 7]), left: 0, working: false });
    expect(p.recordFailed.mock.calls.map(call => [call[2], call[3], call[4]])).toEqual([
      [3, 'digest-3', { planDigest: 'plan', failures: ['failure-3'] }],
      [7, 'digest-7', { planDigest: 'plan', failures: ['failure-7'] }],
    ]);
    expect(p.recordPassed.mock.calls.map(([input]) => input)).toEqual([0, 1, 2, 4, 5, 6, 8, 9].map(ordinal => ({
      jobId: job.id, ordinal, refId: `ref-${ordinal}`, receipt: { planDigest: 'plan', failures: [] },
    })));
  });

  it('records a pass with the review choice it was measured with, as Keep tells its own full-size result', async () => {
    const job = fakeJob(2);
    const p = ports(job, {
      readDraft: vi.fn(async (jobId: string, ordinal: number) =>
        (ordinal === 1 ? { ...draft(jobId, ordinal), reviewOverride: 'keep-size' } : draft(jobId, ordinal)) as ProjectMethodCandidateRecord),
    });
    startFullSizePass(job, [0, 1], p);
    await finished(job.id);
    const inputs = p.recordPassed.mock.calls.map(([input]) => input);
    expect(inputs[0]).not.toHaveProperty('reviewOverride');
    expect(inputs[1]).toEqual({ jobId: job.id, ordinal: 1, refId: 'ref-1', receipt: { planDigest: 'plan', failures: [] }, reviewOverride: 'keep-size' });
  });

  it('counts a draft made at full size as passed without materializing it', async () => {
    const job = fakeJob(2);
    const p = ports(job, { readDraft: vi.fn(async (jobId: string, ordinal: number) => draft(jobId, ordinal, ordinal !== 1)) });
    startFullSizePass(job, [0, 1], p);
    await finished(job.id);
    expect(fullSizePassState(job.id)!.passed).toEqual(new Set([0, 1]));
    expect(p.materialize.mock.calls.map(call => call[1].ordinal)).toEqual([0]);
  });

  it('leaves an unavailable or thrown result uncounted and tries it again on the next start', async () => {
    const job = fakeJob(3);
    const first = ports(job, {
      materialize: vi.fn(async (_plan, record) => {
        if (record.ordinal === 0) return { kind: 'unavailable' } as const;
        if (record.ordinal === 1) throw new Error('worker deadline');
        return full(record);
      }),
    });
    startFullSizePass(job, ordinals(3), first);
    await finished(job.id);
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set([2]), failed: 0, left: 2 });
    expect(first.recordPassed).toHaveBeenCalledTimes(1);
    expect(first.recordFailed).not.toHaveBeenCalled();

    const second = ports(job);
    startFullSizePass(job, ordinals(3), second);
    await finished(job.id);
    expect(second.materialize.mock.calls.map(call => call[1].ordinal)).toEqual([0, 1]);
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set([0, 1, 2]), left: 0 });
  });

  it('names the drafts it tried and could not measure, and tries them again on the next start', async () => {
    const job = fakeJob(4);
    const first = ports(job, {
      materialize: vi.fn(async (_plan, record) => {
        if (record.ordinal === 1) return { kind: 'unavailable' } as const;
        return record.ordinal === 2 ? needsCheck(2) : full(record);
      }),
      // The photo is open in the editor, so the failure could not be written.
      recordFailed: vi.fn<Ports['recordFailed']>(async () => false),
    });
    startFullSizePass(job, ordinals(4), first);
    await finished(job.id);
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set([0, 3]), unmeasured: new Set([1, 2]), failed: 0, working: false });

    let release: (() => void) | undefined;
    const second = ports(job, {
      materialize: vi.fn((_plan, record) => new Promise<ProjectMethodMaterialization>(resolve => { release = () => resolve(full(record)); })),
    });
    startFullSizePass(job, ordinals(4), second);
    await vi.waitFor(() => expect(second.materialize).toHaveBeenCalledTimes(1));
    expect(fullSizePassState(job.id)).toMatchObject({ unmeasured: new Set(), working: true });
    release?.();
    await vi.waitFor(() => expect(second.materialize).toHaveBeenCalledTimes(2));
    release?.();
    await finished(job.id);
    expect(second.materialize.mock.calls.map(call => call[1].ordinal)).toEqual([1, 2]);
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set([0, 1, 2, 3]), unmeasured: new Set() });
  });

  it('does not measure again on a restart a draft it moved to "need you", unless the draft was made again', async () => {
    const job = fakeJob(3);
    const first = ports(job, { materialize: vi.fn(async (_plan, record) => record.ordinal === 1 ? needsCheck(1) : full(record)) });
    startFullSizePass(job, ordinals(3), first);
    await finished(job.id);
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set([0, 2]), failed: 1 });

    const second = ports(job);
    startFullSizePass(job, ordinals(3), second);
    await finished(job.id);
    expect(second.readDraft.mock.calls.map(call => call[1])).toEqual([1]);
    expect(second.materialize).not.toHaveBeenCalled();
    expect(second.recordFailed).not.toHaveBeenCalled();
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set([0, 2]), failed: 1, left: 0, unmeasured: new Set() });

    const remade = ports(job, { readDraft: vi.fn(async (jobId: string, ordinal: number) => ({ ...draft(jobId, ordinal), payloadDigest: 'digest-1-again' })) });
    startFullSizePass(job, ordinals(3), remade);
    await finished(job.id);
    expect(remade.materialize.mock.calls.map(call => call[1].ordinal)).toEqual([1]);
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set([0, 1, 2]), failed: 0 });
  });

  it('does not count a full result with another plan digest or one that fails validation', async () => {
    const job = fakeJob(3);
    validate.mockImplementation(async (_plan, record) => (record as ProjectMethodCandidateRecord).ordinal !== 1);
    const p = ports(job, { materialize: vi.fn(async (_plan, record) => full(record, record.ordinal === 0 ? 'other-plan' : 'plan')) });
    startFullSizePass(job, ordinals(3), p);
    await finished(job.id);
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set([2]), failed: 0, left: 2 });
    expect(p.recordPassed.mock.calls.map(([input]) => input.ordinal)).toEqual([2]);
  });

  it('waits while mayWork is false and starts once it turns true', async () => {
    vi.useFakeTimers();
    const job = fakeJob(1);
    let may = false;
    const p = ports(job, { mayWork: vi.fn(() => may) });
    startFullSizePass(job, [0], p);
    await vi.advanceTimersByTimeAsync(FULL_SIZE_PASS_WAIT_MS * 5);
    expect(p.mayWork.mock.calls.length).toBeGreaterThan(1);
    expect(p.readDraft).not.toHaveBeenCalled();
    expect(p.materialize).not.toHaveBeenCalled();
    may = true;
    await vi.advanceTimersByTimeAsync(FULL_SIZE_PASS_WAIT_MS);
    expect(p.materialize).toHaveBeenCalledTimes(1);
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set([0]), working: false });
  });

  it('gives up the photo in flight when the machine is wanted, and measures it again once it is free', async () => {
    vi.useFakeTimers();
    const job = fakeJob(2);
    let may = true;
    let notify: (() => void) | undefined;
    let release: (() => void) | undefined;
    const signals: AbortSignal[] = [];
    const p = ports(job, {
      mayWork: vi.fn(() => may),
      subscribeMayWork: vi.fn((listener: () => void) => { notify = listener; return () => { notify = undefined; }; }),
      materialize: vi.fn((_plan, record, signal) => {
        signals.push(signal);
        if (signals.length > 1) return Promise.resolve(full(record));
        return new Promise<ProjectMethodMaterialization>(resolve => { release = () => resolve(full(record)); });
      }),
    });
    startFullSizePass(job, [0, 1], p);
    await vi.advanceTimersByTimeAsync(0);
    expect(p.materialize).toHaveBeenCalledTimes(1);

    may = false;
    notify?.();
    expect(signals[0]!.aborted).toBe(true);
    // An answer arriving after the yield is not used.
    release?.();
    await vi.advanceTimersByTimeAsync(FULL_SIZE_PASS_WAIT_MS * 3);
    expect(p.materialize).toHaveBeenCalledTimes(1);
    expect(p.recordPassed).not.toHaveBeenCalled();
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set(), unmeasured: new Set(), failed: 0, working: true });

    may = true;
    await vi.advanceTimersByTimeAsync(FULL_SIZE_PASS_WAIT_MS);
    expect(p.materialize.mock.calls.map(call => call[1].ordinal)).toEqual([0, 0, 1]);
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set([0, 1]), unmeasured: new Set(), working: false });
    expect(notify).toBeUndefined();
  });

  it('without a subscription still gives up the photo in flight within one wait', async () => {
    vi.useFakeTimers();
    const job = fakeJob(1);
    let may = true;
    let seen: AbortSignal | undefined;
    const p = ports(job, {
      mayWork: vi.fn(() => may),
      materialize: vi.fn((_plan, _record, signal) => { seen = signal; return new Promise<ProjectMethodMaterialization>(() => undefined); }),
    });
    startFullSizePass(job, [0], p);
    await vi.advanceTimersByTimeAsync(0);
    may = false;
    await vi.advanceTimersByTimeAsync(FULL_SIZE_PASS_WAIT_MS);
    expect(seen?.aborted).toBe(true);
  });

  it('skips what was measured before, and measures everything when that read fails', async () => {
    const job = fakeJob(8);
    const p = ports(job, { measuredBefore: vi.fn(async () => new Set([0, 2, 4, 6, 7])) });
    startFullSizePass(job, ordinals(8), p);
    await finished(job.id);
    expect(p.materialize.mock.calls.map(call => call[1].ordinal)).toEqual([1, 3, 5]);
    expect(fullSizePassState(job.id)!.passed.size).toBe(8);

    const fresh = fakeJob(8);
    const failing = ports(fresh, { measuredBefore: vi.fn(async () => { throw new Error('record unreadable'); }) });
    startFullSizePass(fresh, ordinals(8), failing);
    await finished(fresh.id);
    expect(failing.materialize).toHaveBeenCalledTimes(8);
  });

  it('keeps no full-size pixels in its state after measuring', async () => {
    const job = fakeJob(2);
    let pixels: WeakRef<Uint8Array> | undefined;
    const p = ports(job, {
      materialize: vi.fn(async (_plan, record) => {
        const result = full(record);
        if (result.kind === 'full') pixels ??= new WeakRef((result.record.nativePixels as unknown as { rgba: Uint8Array }).rgba);
        return result;
      }),
    });
    startFullSizePass(job, [0, 1], p);
    await finished(job.id);
    expect(pixels?.deref()).toBeDefined();
    const seen = new Set<unknown>();
    const typedArrays: unknown[] = [];
    const walk = (value: unknown) => {
      if (!value || typeof value !== 'object' || seen.has(value)) return;
      seen.add(value);
      if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) typedArrays.push(value);
      const children = value instanceof Set || value instanceof Map ? [...value.values()] : Object.values(value);
      for (const child of children) walk(child);
    };
    walk(fullSizePassState(job.id));
    expect(typedArrays).toEqual([]);
    expect(fullSizePassState(job.id)).toEqual({ jobId: job.id, passed: new Set([0, 1]), unmeasured: new Set(), failedOrdinals: new Set(), failed: 0, left: 0, working: false });
  });

  it('stop aborts the photo in flight and calls no port afterwards', async () => {
    const job = fakeJob(3);
    let release: ((value: ProjectMethodMaterialization) => void) | undefined;
    let seenSignal: AbortSignal | undefined;
    const p = ports(job, {
      materialize: vi.fn((_plan, record, signal) => {
        seenSignal = signal;
        return new Promise<ProjectMethodMaterialization>(resolve => { release = () => resolve(full(record)); });
      }),
    });
    const handle = startFullSizePass(job, ordinals(3), p);
    await vi.waitFor(() => expect(p.materialize).toHaveBeenCalledTimes(1));
    const calls = () => [p.readDraft, p.materialize, p.recordPassed, p.recordFailed, p.mayWork, p.measuredBefore]
      .map(port => port.mock.calls.length);
    handle.stop();
    expect(seenSignal?.aborted).toBe(true);
    const before = calls();
    release?.(undefined as never);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(calls()).toEqual(before);
    expect(validate).not.toHaveBeenCalled();
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set(), working: false });
  });

  it('does nothing for a live run or a run without review drafts', async () => {
    for (const job of [fakeJob(2, { status: 'running' }), fakeJob(2, { reviewDrafts: false })]) {
      const p = ports(job);
      const listener = vi.fn();
      const unsubscribe = subscribeFullSizePass(listener);
      startFullSizePass(job, [0, 1], p).stop();
      await new Promise(resolve => setTimeout(resolve, 10));
      unsubscribe();
      expect(fullSizePassState(job.id)).toBeNull();
      expect(listener).not.toHaveBeenCalled();
      expect(Object.values(p).every(port => port.mock.calls.length === 0)).toBe(true);
    }
  });
});

describe('createFullSizePassPorts', () => {
  it('measures nothing on the main thread where there is no worker, leaving the draft to Keep', async () => {
    expect(typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined').toBe(true);
    const real = createFullSizePassPorts('fullsize-project', { recordPassed: async () => undefined, measuredBefore: async () => new Set() });
    const job = fakeJob(1);
    const result = await real.materialize(job.plan, draft(job.id, 0), new AbortController().signal);
    real.dispose();
    expect(result).toEqual({ kind: 'unavailable' });
    expect(mainThreadMaterialize).not.toHaveBeenCalled();
  });
  it('tells the pass when a Keep All starts on this project, and is not free while it runs', async () => {
    const { beginCatalogueKeepAll, endCatalogueKeepAll } = await import('@/ui/projects/catalogue-flow/catalogueKeepAllState');
    const real = createFullSizePassPorts('fullsize-project', { recordPassed: async () => undefined, measuredBefore: async () => new Set() });
    const listener = vi.fn();
    const unsubscribe = real.subscribeMayWork!(listener);
    expect(real.mayWork()).toBe(true);
    expect(beginCatalogueKeepAll('fullsize-project', 3)).not.toBeNull();
    try {
      expect(listener).toHaveBeenCalled();
      expect(real.mayWork()).toBe(false);
    } finally {
      endCatalogueKeepAll('fullsize-project');
      unsubscribe();
      real.dispose();
    }
    listener.mockClear();
    beginCatalogueKeepAll('fullsize-project', 1);
    endCatalogueKeepAll('fullsize-project');
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('memory-bounded concurrency for the full-size pass', () => {
  it('sizes up to 3 workers for <=12 MP photos and allows 2 workers for 12-24 MP when the memory budget fits', () => {
    const GiB = 1024 ** 3;
    const MiB = 1024 ** 2;
    const targetsOf = (width: number, height: number, length = 10) =>
      Array.from({ length }, () => ({ sourceJson: JSON.stringify({ width, height }) }));
    const smallTargets = targetsOf(2000, 2000);
    const exact12MpTargets = targetsOf(4000, 3000);
    const phone12MpTargets = targetsOf(4032, 3024); // 12.19 MP
    const large24MpTargets = targetsOf(6000, 4000); // 24.00 MP
    const phone24MpTargets = targetsOf(5712, 4284); // 24.47 MP
    const huge30MpTargets = targetsOf(6720, 4480); // 30.11 MP
    const chromeHeadroom = { hardwareConcurrency: 16, deviceMemory: 16, heapLimit: 4 * GiB, heapUsed: 512 * MiB };

    // <= 12 MP stays identical to the existing 3-worker memory-bounded behavior.
    expect(fullSizePassConcurrency(smallTargets, 10, { hardwareConcurrency: 8, deviceMemory: 8 })).toBe(3);
    expect(fullSizePassConcurrency(smallTargets, 10, { hardwareConcurrency: 4, deviceMemory: 8 })).toBe(2);
    expect(fullSizePassConcurrency(smallTargets, 1, { hardwareConcurrency: 8, deviceMemory: 8 })).toBe(1);
    expect(fullSizePassConcurrency(exact12MpTargets, 10, chromeHeadroom)).toBe(3);
    expect(fullSizePassConcurrency(exact12MpTargets, 10, { hardwareConcurrency: 8, deviceMemory: 8 })).toBe(2);

    // 12-24 MP uses the memory cap up to 2 workers when budget and cores allow.
    expect(fullSizePassConcurrency(phone12MpTargets, 10, { hardwareConcurrency: 8, deviceMemory: 8 })).toBe(2);
    expect(fullSizePassConcurrency(phone12MpTargets, 10, chromeHeadroom)).toBe(2);
    expect(fullSizePassConcurrency(large24MpTargets, 10, chromeHeadroom)).toBe(2);
    expect(fullSizePassConcurrency(phone24MpTargets, 10, chromeHeadroom)).toBe(2);

    // Tight memory, missing heap headroom at 24 MP, low core count, or >25.4 MP still serializes to 1.
    expect(fullSizePassConcurrency(large24MpTargets, 10, { hardwareConcurrency: 16, deviceMemory: 16 })).toBe(1);
    expect(fullSizePassConcurrency(large24MpTargets, 10, { ...chromeHeadroom, heapUsed: 2.5 * GiB })).toBe(1);
    expect(fullSizePassConcurrency(phone12MpTargets, 10, { hardwareConcurrency: 8 })).toBe(1);
    expect(fullSizePassConcurrency(phone12MpTargets, 10, { hardwareConcurrency: 8, deviceMemory: 2 })).toBe(1);
    expect(fullSizePassConcurrency(phone12MpTargets, 10, { hardwareConcurrency: 2, deviceMemory: 8 })).toBe(1);
    expect(fullSizePassConcurrency(huge30MpTargets, 10, chromeHeadroom)).toBe(1);

    // Mixed batches size from the largest target: one 12.19 MP photo allows 2 workers; one 30 MP photo serializes to 1.
    expect(fullSizePassConcurrency([...targetsOf(2000, 2000, 9), ...targetsOf(4032, 3024, 1)], 10, { hardwareConcurrency: 8, deviceMemory: 8 })).toBe(2);
    expect(fullSizePassConcurrency([...targetsOf(2000, 2000, 9), ...targetsOf(6720, 4480, 1)], 10, chromeHeadroom)).toBe(1);
  });

  it('never admits more than one worker unless every worker fits the pool budget at the largest photo', () => {
    const GiB = 1024 ** 3;
    const MiB = 1024 ** 2;
    const capacities = [
      { hardwareConcurrency: 16, deviceMemory: 16, heapLimit: 4 * GiB, heapUsed: 512 * MiB },
      { hardwareConcurrency: 8, deviceMemory: 8, heapLimit: 4 * GiB, heapUsed: 1 * GiB },
      { hardwareConcurrency: 8, deviceMemory: 8 },
      { hardwareConcurrency: 8, deviceMemory: 4 },
      { hardwareConcurrency: 8 },
    ];
    for (const capacity of capacities) {
      const { budget } = projectMethodKeepPoolLimits(10, capacity);
      for (let megapixels = 1; megapixels <= 40; megapixels += 0.25) {
        const side = Math.round(Math.sqrt(megapixels * 1_000_000));
        const targets = Array.from({ length: 10 }, () => ({ sourceJson: JSON.stringify({ width: side, height: side }) }));
        const workers = fullSizePassConcurrency(targets, 10, capacity);
        if (workers > 1) expect(workers * projectMethodKeepWorkingBytes(side * side)).toBeLessThanOrEqual(budget);
        if (side * side > 12_000_000) expect(workers).toBeLessThanOrEqual(2);
      }
    }
  });

  it('materializes up to concurrency drafts in parallel while committing recordPassed in strict ordinal order', async () => {
    const job = fakeJob(5);
    const resolvers = new Map<number, () => void>();
    let peakInFlight = 0;
    let inFlight = 0;
    const p = ports(job, {
      concurrency: 3,
      materialize: vi.fn((_plan, record) => {
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        return new Promise<ProjectMethodMaterialization>(resolve => {
          resolvers.set(record.ordinal, () => {
            inFlight--;
            resolve(full(record));
          });
        });
      }),
    });
    startFullSizePass(job, ordinals(5), p);
    await vi.waitFor(() => expect(resolvers.size).toBe(3));
    expect(peakInFlight).toBe(3);

    // Finish ordinal 2 and 1 before ordinal 0: commits must wait for ordinal 0 so recordPassed stays ordered.
    resolvers.get(2)!();
    resolvers.get(1)!();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(p.recordPassed).not.toHaveBeenCalled();

    resolvers.get(0)!();
    await vi.waitFor(() => expect(p.recordPassed).toHaveBeenCalledTimes(3));
    expect(p.recordPassed.mock.calls.map(([input]) => input.ordinal)).toEqual([0, 1, 2]);
    await vi.waitFor(() => expect(resolvers.has(3) && resolvers.has(4)).toBe(true));
    resolvers.get(4)!();
    resolvers.get(3)!();
    await finished(job.id);
    expect(p.recordPassed.mock.calls.map(([input]) => input.ordinal)).toEqual([0, 1, 2, 3, 4]);
    expect(fullSizePassState(job.id)).toMatchObject({ passed: new Set([0, 1, 2, 3, 4]), left: 0, working: false });
  });
});

/**
 * Cost bench, numbers only: 50 review drafts at 1,536 px measured through the pass with the real materialize and
 * validation (the main-thread path Keep falls back to without a worker). Opt-in: `GIMPSHOP_FULLSIZE_BENCH=1`.
 */
describe.runIf(process.env.GIMPSHOP_FULLSIZE_BENCH === '1')('full-size pass cost', () => {
  it('measures 50 drafts at 1,536 px', async () => {
    const actual = await vi.importActual<typeof import('@/lib/automation/project/jobs/projectMethodCandidate')>('@/lib/automation/project/jobs/projectMethodCandidate');
    const { methodJobTestSetup } = await import('@/lib/automation/project/jobs/projectMethodTestFixtures');
    const { prepareProjectMethodItem } = await import('@/lib/automation/project/jobs/projectMethodPrepareItem');
    const { projectMethodTargetHead } = await import('@/lib/automation/project/jobs/projectMethodPlan');
    const { projectMethodSource } = await import('@/lib/automation/project/jobs/projectMethodTypes');
    const setup = await methodJobTestSetup(() => 1_000, false, [], { targetEdge: 1536, sourceScale: 28 });
    const claim = await setup.database.claim('method-job', 'tab', 10_000);
    if (claim.status !== 'claimed') throw new Error('Expected an active method job.');
    const { plan } = claim.job;
    const target = plan.projectMethod!.targets[0]!;
    const prepared = await prepareProjectMethodItem({ source: setup.sources[0]!, expected: projectMethodSource(target),
      definition: setup.version.definition, parameters: setup.proof.parameters, markSet: null, assertActive: () => undefined, reviewDraft: true });
    if (prepared.kind !== 'passed' || prepared.result.status !== 'review-draft') throw new Error('Expected a review-sized draft.');
    const made = await actual.createMethodCandidateRecord(claim.job.id, 0, prepared.result, undefined, projectMethodTargetHead(target));
    expect(made.candidate.width).toBe(1536);
    expect(made.candidate.deferredRaster).toBeTruthy();
    validate.mockImplementation(async (_plan, record) => actual.validateMethodCandidate(plan, record as ProjectMethodCandidateRecord));
    const job = { ...fakeJob(50), plan: { ...plan, projectMethod: { ...plan.projectMethod!, targets: Array.from({ length: 50 }, () => target) } } } as AutomationJobRecord;
    const p = ports(job, {
      readDraft: vi.fn(async (jobId: string, ordinal: number) => ({ ...made, jobId, ordinal })),
      materialize: vi.fn(async () => actual.materializeProjectMethodCandidate(plan, made)),
    });
    const started = performance.now();
    startFullSizePass(job, ordinals(50), p);
    await vi.waitFor(() => expect(fullSizePassState(job.id)?.working).toBe(false), { timeout: 600_000, interval: 50 });
    const seconds = (performance.now() - started) / 1000;
    expect(fullSizePassState(job.id)).toMatchObject({ failed: 0, left: 0 });
    expect(fullSizePassState(job.id)!.passed.size).toBe(50);
    console.log(`full-size pass: 50 drafts at ${made.candidate.width}x${made.candidate.height} in ${seconds.toFixed(1)} s (${(seconds * 20).toFixed(0)} ms each)`);
  }, 900_000);
});
