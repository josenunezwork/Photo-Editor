import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE } from '@/lib/automation/recipe/executionGate';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipes';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import type { LibraryProject } from '@/lib/library/types';
import { AutomationJobsDatabase } from './database';
import { AutomationJobCoordinator, type AutomationJobHeartbeatTimer } from './coordinator';
import { buildProjectBatchSubmission } from './projectBatchPlan';

function fakeTimer() {
  const ticks = new Map<object, { tick: () => void; ms: number }>();
  const cleared: unknown[] = [];
  const timer: AutomationJobHeartbeatTimer = {
    set: (tick, ms) => { const handle = {}; ticks.set(handle, { tick, ms }); return handle; },
    clear: (handle) => { cleared.push(handle); ticks.delete(handle as object); },
  };
  const tickAll = () => { for (const { tick } of ticks.values()) tick(); };
  return { timer, ticks, cleared, tickAll };
}

async function settled(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe('the lease heartbeat runs on the timer it is given', { timeout: 90_000 }, () => {
  it('renews a Look run’s lease on each tick and clears the timer when the run ends', async () => {
    const { methodJobTestSetup } = await import('./projectMethodTestFixtures');
    const s = await methodJobTestSetup(() => 1_000);
    const fake = fakeTimer();
    const renew = vi.spyOn(s.database, 'renewLease');
    const renewalsPerTick: number[] = [];
    const coordinator = new AutomationJobCoordinator({
      database: s.database, ownerId: 'tab', now: () => 1_000, getRuntime: () => null, getProject: async () => s.project,
      heartbeatTimer: fake.timer, heartbeatMs: 3_000,
      projectMethod: {
        readSource: async (...args: Parameters<typeof s.publication.readSource>) => {
          if (renewalsPerTick.length === 0) {
            for (let tick = 0; tick < 2; tick += 1) {
              const before = renew.mock.calls.length;
              fake.tickAll();
              await settled();
              renewalsPerTick.push(renew.mock.calls.length - before);
            }
          }
          return s.publication.readSource(...args);
        },
      },
    });
    expect(await coordinator.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toMatchObject({ status: 'ran', jobId: 'method-job' });
    expect([...fake.cleared]).toHaveLength(1);
    expect(fake.ticks.size).toBe(0);
    expect(renewalsPerTick).toEqual([1, 1]);
    expect((await s.database.load('method-job')).job?.status).toBe('succeeded');
  });

  it('renews a project batch’s lease on each tick and clears the timer when the run ends', async () => {
    const database = new AutomationJobsDatabase({ databaseName: `coord-heartbeat-timer-${Math.random()}`, indexedDb: new IDBFactory() });
    const current: LibraryProject = {
      id: 'project-1', name: 'Campaign', createdAt: 1, updatedAt: 10,
      documents: [{ id: 'doc', title: 'asset.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1,
        source: { kind: 'snapshot', tileDocumentId: 'tile' } }],
    } as LibraryProject;
    const recipe: AutomationRecipe = { id: 'batch-look', name: 'Batch Look', description: 'Apply look.', loop: 'product-cleanup', tags: ['test'],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }] };
    expect((await database.submit(buildProjectBatchSubmission({ dedupeKey: 'heartbeat', projectId: current.id, projectUpdatedAt: current.updatedAt,
      documentRefIds: ['doc'], recipe }, current))).status).toBe('created');
    const fake = fakeTimer();
    const renew = vi.spyOn(database, 'renewLease');
    let renewals = -1;
    const result = await new AutomationJobCoordinator({
      database, ownerId: 'tab', getProject: async () => current, getRuntime: () => ({}) as AutomationRuntime,
      heartbeatTimer: fake.timer, heartbeatMs: 3_000,
      runProjectBatch: async () => {
        const before = renew.mock.calls.length;
        fake.tickAll();
        await settled();
        renewals = renew.mock.calls.length - before;
        throw new Error('stop here');
      },
    }).runNext();
    expect(result.status).not.toBe('idle');
    expect(renewals).toBe(1);
    expect(fake.cleared).toHaveLength(1);
    expect(fake.ticks.size).toBe(0);
  });

  it('keeps the page’s own timer when no timer is given', async () => {
    const { methodJobTestSetup } = await import('./projectMethodTestFixtures');
    const s = await methodJobTestSetup(() => 1_000);
    const setInterval = vi.spyOn(globalThis, 'setInterval');
    const clearInterval = vi.spyOn(globalThis, 'clearInterval');
    const coordinator = new AutomationJobCoordinator({
      database: s.database, ownerId: 'tab', now: () => 1_000, getRuntime: () => null, getProject: async () => s.project,
      heartbeatMs: 3_000, projectMethod: { readSource: s.publication.readSource },
    });
    expect(await coordinator.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toMatchObject({ status: 'ran' });
    const heartbeat = setInterval.mock.calls.findIndex(([, ms]) => ms === 3_000);
    expect(heartbeat).toBeGreaterThanOrEqual(0);
    expect(clearInterval).toHaveBeenCalledWith(setInterval.mock.results[heartbeat]!.value);
  });
});
