// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AutomationJobsDatabase,
  automationJobsDatabase,
  type AutomationJobMutationResult,
} from '@/lib/automation/project/jobs/database';
import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';

import { AUTOMATION_JOB_CONTROL_OUTCOME_COPY, automationJobControlReturnedText } from './automationJobControlOutcomeCopy';
import { AUTOMATION_JOB_CONTROL_OUTCOME_LIMIT, automationJobSavedControlState } from './automationJobControlOutcomes';
import { useAutomationJobControlOutcomes } from './useAutomationJobControlOutcomes';

const coordinator = vi.hoisted(() => ({
  requestJobControl: vi.fn<(id: string, action: 'pause' | 'cancel' | 'resume') => Promise<AutomationJobMutationResult>>(),
  setJobPinned: vi.fn<(id: string, pinned: boolean) => Promise<AutomationJobMutationResult>>(),
  setJobNotBefore: vi.fn<(id: string, notBeforeAt: number | null) => Promise<AutomationJobMutationResult>>(),
}));
vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({
  useAutomationJobCoordinator: () => coordinator,
}));

const plan: AutomationJobPlan = {
  schemaVersion: 1, kind: 'generic-v1', recipeId: 'control-test', recipeVersion: '1',
  recipeSnapshot: { id: 'control-test', name: 'Control Test', description: 'Local control fixture.',
    loop: 'proofing-handoff', tags: [], steps: [{ type: 'operator-note', note: 'Observe controls.' }] },
  target: { kind: 'attachments' }, parameters: {}, attachments: [],
  steps: [{ id: 'observe', label: 'Observe', sideEffect: 'none' }],
};
let database: AutomationJobsDatabase;

function held<T>() {
  let resolve!: (result: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function seed(id: string) {
  await database.submit({ id, dedupeKey: id, plan });
  const result = await database.load(id);
  if (!result.job) throw new Error('Fixture was not saved.');
  return result.job;
}
function harness() {
  let visit: object | null = {};
  const getVisit = () => visit;
  const gesture = vi.fn();
  const announce = vi.fn();
  const mounted = renderHook(({ open }) => useAutomationJobControlOutcomes(open, getVisit, gesture, announce), {
    initialProps: { open: true },
  });
  return { ...mounted, gesture, announce, changeVisit: (next: object | null) => { visit = next; } };
}

beforeEach(() => {
  database = new AutomationJobsDatabase({ databaseName: 'jobs-control-test', indexedDb: new IDBFactory(), now: () => 1000 });
  coordinator.requestJobControl.mockReset().mockImplementation((id, action) => database.requestControl(id, action, 'operator'));
  coordinator.setJobPinned.mockReset().mockImplementation((id, pinned) => database.setPinned(id, pinned));
  coordinator.setJobNotBefore.mockReset().mockImplementation((id, time) => database.setNotBefore(id, time));
  vi.spyOn(automationJobsDatabase, 'load').mockImplementation((id) => database.load(id));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Jobs control outcomes with native durable controls', () => {
  it('records queued Pause and Start Now from returned records without claiming execution', async () => {
    await seed('pause');
    await seed('start');
    await database.setNotBefore('start', 2000);
    const h = harness();
    await act(async () => { await h.result.current.runControl('pause', 'Pause Job', { kind: 'pause', requested: 'pause' }); });
    const paused = (await database.load('pause')).job!;
    expect(paused.status).toBe('paused');
    expect(h.result.current.outcomeFor('pause')?.acknowledgement).toMatchObject({
      phase: 'acknowledged', text: automationJobControlReturnedText({ kind: 'pause', requested: 'pause' }, automationJobSavedControlState(paused)),
    });
    await act(async () => { await h.result.current.runControl('start', 'Start Job', { kind: 'start-now', requested: null }); });
    const queued = (await database.load('start')).job!;
    expect(queued.status).toBe('queued');
    expect(queued.notBeforeAt).toBeUndefined();
    expect(h.result.current.latest?.acknowledgement?.text).toBe(automationJobControlReturnedText(
      { kind: 'start-now', requested: null }, automationJobSavedControlState(queued),
    ));
    expect(h.announce).toHaveBeenCalledTimes(2);
  });

  it('preserves Cancel ownership in a running returned record', async () => {
    await seed('running');
    await database.claim('running', 'runner', 1000);
    await database.requestControl('running', 'cancel', 'operator');
    const h = harness();
    await act(async () => { await h.result.current.runControl('running', 'Running Job', { kind: 'pause', requested: 'pause' }); });
    const saved = (await database.load('running')).job!;
    expect(saved.control.kind).toBe('cancel');
    expect(saved.status).toBe('running');
    expect(h.result.current.latest?.acknowledgement?.text).toBe(automationJobControlReturnedText(
      { kind: 'pause', requested: 'pause' }, automationJobSavedControlState(saved),
    ));
  });

  it('keeps a persisted but rejected Pin unconfirmed after a single explicit saved-state read', async () => {
    await seed('uncertain');
    coordinator.setJobPinned.mockImplementationOnce(async (id, pinned) => {
      await database.setPinned(id, pinned);
      throw new Error('Notification failed after persistence.');
    });
    const h = harness();
    await act(async () => { await h.result.current.runControl('uncertain', 'Uncertain Job', { kind: 'pin', requested: true }); });
    expect(h.result.current.latest?.acknowledgement?.phase).toBe('unconfirmed');
    expect(automationJobsDatabase.load).not.toHaveBeenCalled();
    await act(async () => { await h.result.current.checkSavedState('uncertain', 'Uncertain Job'); });
    expect(automationJobsDatabase.load).toHaveBeenCalledExactlyOnceWith('uncertain');
    expect(coordinator.setJobPinned).toHaveBeenCalledExactlyOnceWith('uncertain', true);
    expect(h.result.current.latest).toMatchObject({
      acknowledgement: { phase: 'unconfirmed', text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.unconfirmed },
      inspection: { phase: 'captured', state: { pinned: true, status: 'queued', control: 'none', notBeforeAt: null, attentionReviewedAt: null, needsAttention: false } },
    });
    expect(Object.keys(h.result.current.latest?.inspection?.state ?? {}).sort()).toEqual([
      'attentionReviewedAt', 'control', 'needsAttention', 'notBeforeAt', 'outcomeLabel', 'pinned', 'status', 'updatedAt',
    ]);
  });

  it('holds per-job identity across close/reopen until the admitted write settles', async () => {
    await seed('reentry');
    const write = held<AutomationJobMutationResult>();
    coordinator.setJobPinned.mockReturnValueOnce(write.promise);
    const h = harness();
    let pending!: Promise<void>;
    act(() => { pending = h.result.current.runControl('reentry', 'Reentry Job', { kind: 'pin', requested: true }); });
    expect(h.result.current.pendingFor('reentry')).toBe('pin');
    act(() => { h.changeVisit(null); h.rerender({ open: false }); });
    act(() => { h.changeVisit({}); h.rerender({ open: true }); });
    expect(h.result.current.latest).toBeNull();
    expect(h.result.current.outcomeFor('reentry')).toBeNull();
    await act(async () => { await h.result.current.runControl('reentry', 'Reentry Job', { kind: 'pin', requested: false }); });
    expect(coordinator.setJobPinned).toHaveBeenCalledTimes(1);
    await act(async () => { write.resolve(await database.setPinned('reentry', true)); await pending; });
    expect(h.result.current.pendingFor('reentry')).toBeNull();
    expect(h.result.current.latest).toBeNull();
    expect(h.announce).not.toHaveBeenCalled();
    await act(async () => { await h.result.current.runControl('reentry', 'Reentry Job', { kind: 'pin', requested: false }); });
    expect(coordinator.setJobPinned).toHaveBeenCalledTimes(2);
    expect(h.result.current.latest?.acknowledgement?.phase).toBe('acknowledged');
  });

  it('lets independent jobs settle without an older call replacing or announcing the latest gesture', async () => {
    await seed('old'); await seed('new');
    const old = held<AutomationJobMutationResult>();
    coordinator.setJobPinned.mockReturnValueOnce(old.promise);
    const h = harness();
    let pending!: Promise<void>;
    act(() => { pending = h.result.current.runControl('old', 'Old Job', { kind: 'pin', requested: true }); });
    await act(async () => { await h.result.current.runControl('new', 'New Job', { kind: 'pin', requested: true }); });
    await act(async () => { old.resolve(await database.setPinned('old', true)); await pending; });
    expect(h.result.current.latest?.jobId).toBe('new');
    expect(h.result.current.outcomeFor('old')?.acknowledgement?.phase).toBe('acknowledged');
    expect(h.result.current.pendingFor('old')).toBeNull();
    expect(h.announce).toHaveBeenCalledTimes(1);
  });

  it('bounds completed scalar entries while retaining only the latest summary', async () => {
    const h = harness();
    for (let index = 0; index <= AUTOMATION_JOB_CONTROL_OUTCOME_LIMIT; index += 1) {
      await seed(`job-${index}`);
      await act(async () => { await h.result.current.runControl(`job-${index}`, `Job ${index}`, { kind: 'pin', requested: true }); });
    }
    expect(h.result.current.outcomeFor('job-0')).toBeNull();
    expect(h.result.current.outcomeFor('job-1')?.jobId).toBe('job-1');
    expect(h.result.current.latest?.jobId).toBe(`job-${AUTOMATION_JOB_CONTROL_OUTCOME_LIMIT}`);
    expect(h.result.current.pendingFor('job-0')).toBeNull();
  });

  it('retires announcements on a newer unrelated gesture while preserving factual settlement', async () => {
    await seed('retired');
    const write = held<AutomationJobMutationResult>();
    coordinator.setJobPinned.mockReturnValueOnce(write.promise);
    const h = harness();
    let pending!: Promise<void>;
    act(() => { pending = h.result.current.runControl('retired', 'Retired Job', { kind: 'pin', requested: true }); });
    act(() => { h.result.current.retirePresentation(); });
    await act(async () => { write.resolve(await database.setPinned('retired', true)); await pending; });
    expect(h.result.current.latest?.acknowledgement?.phase).toBe('acknowledged');
    expect(h.announce).not.toHaveBeenCalled();
  });

  it.each(['missing', 'corrupt', 'fenced', 'invalid-transition'] as const)('retains a typed %s refusal', async (status) => {
    coordinator.setJobPinned.mockResolvedValueOnce({ status });
    const h = harness();
    await act(async () => { await h.result.current.runControl('refused', 'Refused Job', { kind: 'pin', requested: true }); });
    expect(h.result.current.latest?.acknowledgement?.phase).toBe('refused');
    expect(h.result.current.pendingFor('refused')).toBeNull();
  });

  it.each(['missing', 'corrupt', 'unavailable', 'wrong-job'] as const)('keeps an explicit %s read observational', async (status) => {
    if (status === 'unavailable') vi.mocked(automationJobsDatabase.load).mockRejectedValueOnce(new Error('Read failed.'));
    else if (status === 'wrong-job') vi.mocked(automationJobsDatabase.load).mockResolvedValueOnce({ corrupt: false, job: await seed('other') });
    else vi.mocked(automationJobsDatabase.load).mockResolvedValueOnce({ corrupt: status === 'corrupt', job: null });
    const h = harness();
    await act(async () => { await h.result.current.checkSavedState('read', 'Read Job'); });
    expect(h.result.current.latest?.inspection?.phase).toBe(status === 'wrong-job' ? 'corrupt' : status);
    expect(h.result.current.latest?.inspection?.state).toBeNull();
    expect(coordinator.setJobPinned).not.toHaveBeenCalled();
    expect(coordinator.requestJobControl).not.toHaveBeenCalled();
    expect(coordinator.setJobNotBefore).not.toHaveBeenCalled();
  });
});
