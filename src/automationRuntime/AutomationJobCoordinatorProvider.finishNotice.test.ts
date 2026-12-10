import { describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/index';
import { createRunFinishNotifier } from '@/lib/platform/runFinishNotice';
import { createRunFinishWatch, createRunPresence, runFinishEnding, runningHereJobId } from './AutomationJobCoordinatorProvider';

function job(patch: Record<string, unknown>): AutomationJobRecord {
  return {
    id: 'job-1', status: 'succeeded', lease: null, outcome: null,
    batchSummary: { total: 300, completed: 300, processed: 263, skipped: 37, needsCheck: 37, exported: 0, nextOrdinal: 300, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' },
    ...patch,
  } as unknown as AutomationJobRecord;
}

describe('runFinishEnding', () => {
  it('reads the three endings from the job record', () => {
    expect(runFinishEnding(job({ status: 'succeeded' }))).toEqual({ kind: 'finished', ready: 263, needsCheck: 37 });
    expect(runFinishEnding(job({ status: 'failed' }))).toEqual({ kind: 'stopped', ready: 263, needsCheck: 37 });
    expect(runFinishEnding(job({ status: 'cancelled' }))).toEqual({ kind: 'stopped', ready: 263, needsCheck: 37 });
    expect(runFinishEnding(job({ status: 'paused', methodHold: { kind: 'storage-full', ordinal: 4, heldByOtherJobs: null, neededBytes: null, at: 1 } })))
      .toEqual({ kind: 'paused', reason: 'storage-full', ready: 263, needsCheck: 37 });
    expect(runFinishEnding(job({ status: 'interrupted' }))).toEqual({ kind: 'paused', reason: 'needs-you', ready: 263, needsCheck: 37 });
  });

  it('has no ending for a job still queued or running, or one that is gone', () => {
    expect(runFinishEnding(job({ status: 'queued' }))).toBeNull();
    expect(runFinishEnding(job({ status: 'running', lease: { ownerId: 'tab', fencingEpoch: 1, expiresAt: 1 } }))).toBeNull();
    expect(runFinishEnding(undefined)).toBeNull();
  });

  it('counts zero for a record without a run summary', () => {
    expect(runFinishEnding(job({ batchSummary: undefined }))).toEqual({ kind: 'finished', ready: 0, needsCheck: 0 });
  });
});

describe('runningHereJobId', () => {
  it('finds only the run leased to this tab', () => {
    const mine = job({ id: 'a', status: 'running', lease: { ownerId: 'tab', fencingEpoch: 1, expiresAt: 1 } });
    const other = job({ id: 'b', status: 'running', lease: { ownerId: 'other', fencingEpoch: 1, expiresAt: 1 } });
    expect(runningHereJobId([other, mine], 'tab')).toBe('a');
    expect(runningHereJobId([other], 'tab')).toBeNull();
  });
});

describe('createRunFinishWatch', () => {
  function harness(jobs: Record<string, AutomationJobRecord>) {
    const notifier = { notify: vi.fn(() => true), clear: vi.fn() };
    const watch = createRunFinishWatch((id) => jobs[id], notifier);
    return { notifier, watch };
  }

  it('sends one notice when the run in this tab ends, with that job\'s end state', () => {
    const { notifier, watch } = harness({ 'job-1': job({}) });
    watch.update(null);
    watch.update('job-1');
    watch.update('job-1');
    expect(notifier.notify).not.toHaveBeenCalled();
    watch.update(null);
    watch.update(null);
    expect(notifier.notify).toHaveBeenCalledTimes(1);
    expect(notifier.notify).toHaveBeenCalledWith('job-1', { kind: 'finished', ready: 263, needsCheck: 37 });
  });

  it('clears the done marker when a new run starts here, and treats a hand-off to the next job as no ending', () => {
    const { notifier, watch } = harness({ 'job-1': job({}), 'job-2': job({ id: 'job-2' }) });
    watch.update('job-1');
    expect(notifier.clear).toHaveBeenCalledTimes(1);
    watch.update('job-2');
    expect(notifier.notify).not.toHaveBeenCalled();
    expect(notifier.clear).toHaveBeenCalledTimes(1);
  });

  it('sends nothing for a run that left running but is back in the queue', () => {
    const { notifier, watch } = harness({ 'job-1': job({ status: 'queued' }) });
    watch.update('job-1');
    watch.update(null);
    expect(notifier.notify).not.toHaveBeenCalled();
  });
});

describe('done marker with two queued runs (review round 1)', () => {
  it('is gone once the person is back and the second run has ended', () => {
    const listeners = new Set<() => void>();
    const doc = {
      hidden: true, title: 'GIMPshop Web',
      addEventListener: (_t: 'visibilitychange', l: () => void) => { listeners.add(l); },
      removeEventListener: (_t: 'visibilitychange', l: () => void) => { listeners.delete(l); },
    };
    const jobs: Record<string, AutomationJobRecord> = { a: job({ id: 'a' }), b: job({ id: 'b' }) };
    const presence = createRunPresence({
      wakeLock: { acquire: () => undefined, release: () => undefined } as never,
      window: { addEventListener: () => undefined, removeEventListener: () => undefined } as never,
      document: doc,
    });
    const notifier = createRunFinishNotifier({ document: doc, permission: () => 'default', createNotice: () => { throw new Error('no'); }, focusWindow: () => undefined });
    const watch = createRunFinishWatch((id) => jobs[id], notifier);
    // Same order as the provider's effects: presence first, then the finish watch.
    const commit = (progress: number | null, id: string | null): void => { presence.update(progress); watch.update(id); };

    commit(10, 'a');
    commit(null, null);
    expect(doc.title).toBe('✓ Done — GIMPshop Web');
    commit(0, 'b');
    expect(doc.title).toBe('0% · GIMPshop Web');
    doc.hidden = false;
    for (const listener of [...listeners]) listener();
    commit(50, 'b');
    commit(null, null);
    expect(doc.title).toBe('GIMPshop Web');
  });
});
