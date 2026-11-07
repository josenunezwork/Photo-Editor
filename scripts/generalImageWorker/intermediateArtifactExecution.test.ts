import { describe, expect, it, vi } from 'vitest';

import { IntermediateArtifactExecution, type IntermediateArtifactExecutionOptions } from './intermediateArtifactExecution';
import type { IntermediateArtifactRegistry } from './intermediateArtifactRegistry';
import type { GeneralImageIntermediateConsumption } from '@/lib/automation/generalImage/intermediateArtifactTypes';

const digest = 'a'.repeat(64);
const consumption = {} as GeneralImageIntermediateConsumption;
const pixels = { width: 1, height: 1, rgba: new Uint8Array([10, 20, 30, 255]) };

function fixture() {
  const events: string[] = [];
  const controller = new AbortController();
  const registry = {
    grant: { taskId: 'task', intentEpoch: 0, recipientDigest: digest, maxImageCostMicros: 100, maxModelCostMicros: 100 },
    signal: controller.signal,
    current: () => !controller.signal.aborted,
    beginConsume: vi.fn(() => ({ token: {}, source: pixels, finalSupport: pixels, artifact: pixels })),
    finishConsume: vi.fn(() => { events.push('finish'); return { lineage: 'image-derived' }; }),
    fail: vi.fn(() => events.push('fail')),
    retire: vi.fn(() => { events.push('retire'); controller.abort(); }),
    releaseExecutorResourcesAfterDrain: (drain: () => Promise<void>) => drain(),
  };
  const releaseTask = vi.fn(() => { events.push('release-task'); });
  const releaseResource = vi.fn(() => { events.push('release-resource'); });
  const scheduler = {
    acquireTask: vi.fn(async () => { events.push('acquire-task'); return releaseTask; }),
    acquireImage: vi.fn(async () => { events.push('acquire-image'); return releaseResource; }),
    acquireModel: vi.fn(async () => { events.push('acquire-model'); return releaseResource; }),
    acquireSandbox: vi.fn(async () => { events.push('acquire-sandbox'); return releaseResource; }),
  };
  const result = { kind: 'candidate', pixels: { width: 1, height: 1, rgbaBase64: 'ChQe/w==' }, report: { summary: 'Done', measurements: {} } };
  const runner = {
    experiment: vi.fn(async () => { events.push('experiment'); return result; }),
    cancel: vi.fn(async () => { events.push('cancel'); }),
  };
  const allocation = { ceilingMicros: 0, dispatched: vi.fn(() => events.push('dispatch')), releaseUnsent: vi.fn(() => events.push('release-unsent')) };
  const options = {
    registry: registry as unknown as IntermediateArtifactRegistry,
    scheduler,
    runner,
    allowances: { reserve: vi.fn(async () => allocation) },
    backend: { imageEdit: vi.fn() },
    review: vi.fn(),
    imageService: { provider: 'fixture', model: 'image', executionRevision: 'fixture-v1', maxCostMicrosPerCall: 10 },
    recipientDigest: digest,
    reviewerIdentity: digest,
    reviewCeilingMicros: 10,
    runtimeDigest: digest,
  } as unknown as IntermediateArtifactExecutionOptions;
  const execution = new IntermediateArtifactExecution(options);
  const stage = (execution as unknown as { stage<T>(kind: 'image' | 'model' | 'sandbox', action: (signal: AbortSignal) => Promise<T>): Promise<T> }).stage.bind(execution);
  return { execution, stage, registry, scheduler, runner, releaseTask, releaseResource, events };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try { await promise; throw new Error('Expected rejection'); } catch (error) { return error; }
}

describe('intermediate stage cleanup', () => {
  it('releases resources in order after a successful action', async () => {
    const f = fixture();
    expect(await f.stage('image', async () => { f.events.push('action'); return 42; })).toBe(42);
    expect(f.events).toEqual(['acquire-task', 'acquire-image', 'action', 'release-resource', 'release-task']);
  });

  it('does not release a lease when task acquisition fails', async () => {
    const f = fixture();
    const error = new Error('task acquisition');
    f.scheduler.acquireTask.mockRejectedValueOnce(error);
    expect(await rejection(f.stage('image', async () => 1))).toBe(error);
    expect(f.releaseTask).not.toHaveBeenCalled();
    expect(f.releaseResource).not.toHaveBeenCalled();
  });

  it('releases the task when resource acquisition fails', async () => {
    const f = fixture();
    const error = new Error('acquisition');
    f.scheduler.acquireImage.mockRejectedValueOnce(error);
    expect(await rejection(f.stage('image', async () => 1))).toBe(error);
    expect(f.events).toEqual(['acquire-task', 'release-task']);
  });

  it.each([undefined, null, false, 0])('preserves the falsy thrown value %s', async value => {
    const f = fixture();
    expect(await rejection(f.stage('model', async () => { throw value; }))).toBe(value);
    expect(f.events.slice(-2)).toEqual(['release-resource', 'release-task']);
  });

  it.each(['resource', 'task', 'both'] as const)('prioritizes the %s release error and blocks later stages', async failure => {
    const f = fixture();
    const actionError = new Error('action');
    const resourceError = new Error('resource');
    const taskError = new Error('task');
    if (failure !== 'task') f.releaseResource.mockImplementationOnce(() => { f.events.push('release-resource'); throw resourceError; });
    if (failure !== 'resource') f.releaseTask.mockImplementationOnce(() => { f.events.push('release-task'); throw taskError; });
    expect(await rejection(f.stage('image', async () => { throw actionError; }))).toBe(failure === 'resource' ? resourceError : taskError);
    expect(f.events.slice(-2)).toEqual(['release-resource', 'release-task']);
    await expect(f.stage('image', async () => 1)).rejects.toMatchObject({ reason: 'unavailable' });
    await expect(f.execution.retire()).rejects.toMatchObject({ reason: 'cleanup-uncertain' });
  });

  it('settles retirement when an in-flight release fails', async () => {
    const f = fixture();
    let enter!: () => void;
    let resume!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; });
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const releaseError = new Error('release');
    f.releaseResource.mockImplementationOnce(() => { f.events.push('release-resource'); throw releaseError; });
    const work = f.stage('image', async () => { enter(); await gate; return 1; });
    await entered;
    const retirement = f.execution.retire();
    const retirementCheck = expect(retirement).rejects.toMatchObject({ reason: 'cleanup-uncertain' });
    resume();
    expect(await rejection(work)).toBe(releaseError);
    await retirementCheck;
    expect(f.releaseTask).toHaveBeenCalledOnce();
  });

  it('waits for an active stage to unwind during retirement', async () => {
    const f = fixture();
    let enter!: () => void;
    let resume!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; });
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const work = f.stage('image', async () => { enter(); await gate; return 1; });
    await entered;
    let retired = false;
    const retirement = f.execution.retire().then(() => { retired = true; });
    await Promise.resolve();
    expect(retired).toBe(false);
    resume();
    expect(await work).toBe(1);
    await retirement;
    expect(retired).toBe(true);
    expect(f.events.slice(-2)).toEqual(['release-resource', 'release-task']);
  });
});

describe('intermediate compose cleanup', () => {
  it('cancels before publishing the parsed result', async () => {
    const f = fixture();
    const output = await f.execution.compose(consumption, 'print("ok")');
    expect(output.kind).toBe('intermediate-final');
    expect(f.events.indexOf('cancel')).toBeLessThan(f.events.indexOf('finish'));
    expect(f.registry.finishConsume).toHaveBeenCalledOnce();
  });

  it.each([undefined, null, false, 0, new Error('experiment')])('cancels and preserves experiment rejection %s', async error => {
    const f = fixture();
    f.runner.experiment.mockImplementationOnce(async () => { f.events.push('experiment'); throw error; });
    expect(await rejection(f.execution.compose(consumption, 'print("ok")'))).toBe(error);
    expect(f.runner.cancel).toHaveBeenCalledOnce();
    expect(f.registry.finishConsume).not.toHaveBeenCalled();
    expect(f.registry.fail).toHaveBeenCalledOnce();
  });

  it.each([false, true])('makes a failed cancellation take priority, experiment fails: %s', async experimentFails => {
    const f = fixture();
    if (experimentFails) f.runner.experiment.mockRejectedValueOnce(new Error('experiment'));
    f.runner.cancel.mockRejectedValueOnce(new Error('cancel'));
    await expect(f.execution.compose(consumption, 'print("ok")')).rejects.toMatchObject({ reason: 'cleanup-uncertain' });
    expect(f.registry.retire).toHaveBeenCalledOnce();
    expect(f.registry.finishConsume).not.toHaveBeenCalled();
    expect(f.registry.fail).toHaveBeenCalledOnce();
    await expect(f.stage('sandbox', async () => 1)).rejects.toMatchObject({ reason: 'unavailable' });
    await expect(f.execution.retire()).rejects.toMatchObject({ reason: 'cleanup-uncertain' });
  });
});
