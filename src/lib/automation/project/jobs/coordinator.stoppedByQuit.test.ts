import { describe, expect, it, vi } from 'vitest';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE } from '@/lib/automation/recipe/executionGate';
import type { AutomationJobsDatabase } from './database';
import { AutomationJobCoordinator, autoResumeRefusalFromMessage } from './coordinator';

// Each case builds a real saved Look; slow on a loaded machine.
describe('a Look run cut by a Quit waits for the person; a crash still continues when safe', { timeout: 90_000 }, () => {
  async function orphanedLookRun(stoppedByQuit: (() => boolean) | undefined) {
    const { methodJobTestSetup } = await import('./projectMethodTestFixtures');
    const s = await methodJobTestSetup(() => 1_000);
    const port = stoppedByQuit ? vi.fn(stoppedByQuit) : undefined;
    const next = new AutomationJobCoordinator({
      database: s.database, ownerId: 'next-launch', now: () => 1_000, getRuntime: () => null, getProject: async () => s.project,
      projectMethod: { readSource: s.publication.readSource }, findAutoResumeBlocker: async () => null,
      ...(port ? { stoppedByQuit: port } : {}),
    });
    return { ...s, port, next };
  }
  async function closeApp(database: AutomationJobsDatabase) {
    const claim = await database.claim('method-job', 'quit-launch', 12_000);
    if (claim.status !== 'claimed') throw new Error('expected the earlier launch to hold the run');
    return claim.fence;
  }
  async function notes(database: AutomationJobsDatabase) {
    return (await database.listEvents('method-job')).events
      .flatMap(event => event.payload.type === 'info' ? [autoResumeRefusalFromMessage(event.payload.message)] : []);
  }

  it('leaves a safe run cut by Quit interrupted, and records the Quit as the reason', async () => {
    const s = await orphanedLookRun(() => true);
    await closeApp(s.database);
    const resume = vi.spyOn(s.database, 'resumeOrphanedRun');
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'idle' });
    expect((await s.database.load('method-job')).job?.status).toBe('interrupted');
    expect(s.next.autoResumeRefusal('method-job')).toBe('stopped-by-quit');
    expect(await notes(s.database)).toEqual(['stopped-by-quit']);
    expect(resume).not.toHaveBeenCalled();
    expect(s.port).toHaveBeenCalledWith(expect.objectContaining({ id: 'method-job' }));
  });

  it('continues a safe run as today when it was not cut by Quit (a crash or a forced kill)', async () => {
    const s = await orphanedLookRun(() => false);
    await closeApp(s.database);
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toMatchObject({ status: 'ran', jobId: 'method-job' });
    expect((await s.database.load('method-job')).job?.status).toBe('succeeded');
    expect(s.next.autoResumeRefusal('method-job')).toBeNull();
  });

  it('continues as today when the Quit answer throws', async () => {
    const s = await orphanedLookRun(() => { throw new Error('storage is unavailable'); });
    await closeApp(s.database);
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toMatchObject({ status: 'ran', jobId: 'method-job' });
    expect((await s.database.load('method-job')).job?.status).toBe('succeeded');
  });

  it('still names a Pause or Cancel asked for before the Quit', async () => {
    const s = await orphanedLookRun(() => true);
    await closeApp(s.database);
    expect(await s.database.requestControl('method-job', 'pause', 'person')).toMatchObject({ status: 'updated' });
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'idle' });
    expect(s.next.autoResumeRefusal('method-job')).toBe('control-pending');
  });

  it('names the Quit ahead of a photo whose result is unconfirmed', async () => {
    const s = await orphanedLookRun(() => true);
    const fence = await closeApp(s.database);
    expect(await s.database.beginItem('method-job', fence, 0)).toMatchObject({ status: 'updated' });
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'idle' });
    expect((await s.database.load('method-job')).job?.status).toBe('interrupted');
    expect(s.next.autoResumeRefusal('method-job')).toBe('stopped-by-quit');
  });

  async function runAndDieBeforeFinalWrite(
    s: Awaited<ReturnType<typeof orphanedLookRun>>,
    stopAt: 'finish-report-step' | 'finish-job',
  ) {
    let dead = false;
    const fenced = { status: 'fenced' } as const;
    const deadTabDb = new Proxy(s.database, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          if (dead) return Promise.resolve(fenced);
          if (stopAt === 'finish-report-step' && prop === 'updateStep' && args[2] === 'record-report' && (args[3] as { status?: string })?.status === 'succeeded') {
            dead = true;
            return Promise.resolve(fenced);
          }
          if (stopAt === 'finish-job' && prop === 'transition' && (args[2] as { status?: string })?.status === 'succeeded') {
            dead = true;
            return Promise.resolve(fenced);
          }
          return (value as (...inner: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const first = new AutomationJobCoordinator({
      database: deadTabDb, ownerId: 'crashed-launch', now: () => 1_000, getRuntime: () => null,
      getProject: async () => s.project, projectMethod: { readSource: s.publication.readSource },
    });
    expect(await first.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'lost-fence', jobId: 'method-job' });
    expect(dead).toBe(true);
  }

  it.each(['finish-report-step', 'finish-job'] as const)(
    'finishes as succeeded when a crash happens after storing the report (%s)',
    async (stopAt) => {
      const s = await orphanedLookRun(() => false);
      await runAndDieBeforeFinalWrite(s, stopAt);
      expect((await s.database.load('method-job')).job?.status).toBe('running');
      expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toMatchObject({ status: 'ran', jobId: 'method-job' });
      const finished = (await s.database.load('method-job')).job;
      expect(finished?.status).toBe('succeeded');
      expect(finished?.artifacts.filter(artifact => artifact.kind === 'report')).toHaveLength(1);
    },
  );
});
