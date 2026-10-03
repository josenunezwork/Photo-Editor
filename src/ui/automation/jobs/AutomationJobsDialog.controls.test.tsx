// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutomationJobsDatabase, automationJobsDatabase, type AutomationJobMutationResult } from '@/lib/automation/project/jobs/database';
import * as library from '@/lib/library/libraryDb';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';

import { AutomationJobsDialog } from './AutomationJobsDialog';
import { AUTOMATION_JOB_CONTROL_OUTCOME_COPY, automationJobControlReturnedText } from './automationJobControlOutcomeCopy';
import { automationJobSavedControlState } from './automationJobControlOutcomes';

const coordinator = vi.hoisted(() => ({
  markJobReviewed: vi.fn(),
  requestJobControl: vi.fn<(id: string, action: 'pause' | 'cancel' | 'resume') => Promise<AutomationJobMutationResult>>(),
  setJobNotBefore: vi.fn(),
  setJobPinned: vi.fn<(id: string, pinned: boolean) => Promise<AutomationJobMutationResult>>(),
}));
vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({ useAutomationJobCoordinator: () => coordinator }));
vi.mock('./AutomationJobCriticDisclosure', () => ({ default: () => null, automationJobCriticDigestLoadedNotifier: () => undefined, useAutomationJobTerminalCriticSummary: () => null }));

const initialJobs = useAutomationJobsStore.getState();
const initialLibrary = useLibraryStore.getState();
let database: AutomationJobsDatabase;
function held() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => { resolve = yes; });
  return { promise, resolve };
}
async function seed() {
  await database.submit({ id: 'control-row', dedupeKey: 'control-row', plan: {
    schemaVersion: 1, kind: 'project-batch-v1', recipeId: 'control-test', recipeVersion: '1',
    recipeSnapshot: { id: 'control-test', name: 'Control Test', description: 'Local control fixture.',
      loop: 'proofing-handoff', tags: [], steps: [{ type: 'operator-note', note: 'Observe controls.' }] },
    target: { kind: 'project', projectId: 'project-1', projectName: 'Control Project' }, parameters: {},
    attachments: [{ kind: 'project-document', id: 'target-1', name: 'Target', projectId: 'project-1', documentRefId: 'document-1' }],
    steps: [{ id: 'observe', label: 'Observe', sideEffect: 'none' }],
  } });
  const saved = (await database.load('control-row')).job;
  if (!saved) throw new Error('Fixture was not saved.');
  useAutomationJobsStore.setState({ jobs: [saved] });
  return saved;
}
function row() {
  const result = document.querySelector<HTMLElement>('[data-automation-job="control-row"]');
  if (!result) throw new Error('Job row is absent.');
  return result;
}
function latest() { return screen.getByRole('region', { name: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.latestHeading }); }

beforeEach(() => {
  database = new AutomationJobsDatabase({ databaseName: 'control-row-test', indexedDb: new IDBFactory(), now: () => 1000 });
  coordinator.requestJobControl.mockReset(); coordinator.setJobPinned.mockReset();
  useAutomationJobsStore.setState({ ...initialJobs, hydrationState: 'ready', jobs: [],
    hydrate: vi.fn(async () => undefined), refresh: vi.fn(async () => true) });
  useLibraryStore.setState({ ...initialLibrary, hydrated: true, hydrationStatus: 'ready', projects: [] });
  vi.spyOn(library, 'loadProjectsStrict').mockResolvedValue([]);
  vi.spyOn(library, 'loadProjectStrict').mockResolvedValue(null);
  vi.spyOn(automationJobsDatabase, 'load').mockImplementation((id) => database.load(id));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); useAutomationJobsStore.setState(initialJobs); useLibraryStore.setState(initialLibrary); });

describe('retained Jobs control presentation', () => {
  it('retains a pending queued Pause across the native row move while Cancel stays independently available', async () => {
    await seed();
    const release = held();
    coordinator.requestJobControl.mockImplementationOnce(async (id, action) => {
      const result = await database.requestControl(id, action, 'operator');
      if (result.status === 'updated') useAutomationJobsStore.setState({ jobs: [result.job] });
      await release.promise;
      return result;
    });
    render(<AutomationJobsDialog open runnerConnected onOpenChange={() => undefined} />);
    const oldRow = row();
    fireEvent.click(within(oldRow).getByRole('button', { name: 'Pause', exact: true }));
    await waitFor(() => { expect(within(row()).getByRole('button', { name: 'Resume', exact: true })).toBeTruthy(); });
    expect(oldRow.isConnected).toBe(false);
    expect((within(row()).getByRole('button', { name: 'Resume', exact: true }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(row()).getByRole('button', { name: 'Cancel', exact: true }) as HTMLButtonElement).disabled).toBe(false);
    expect(latest().textContent).toContain(AUTOMATION_JOB_CONTROL_OUTCOME_COPY.latestHeading);
    const close = screen.getByRole('button', { name: 'Close automation jobs', exact: true });
    close.focus();
    await act(async () => { release.resolve(); await release.promise; });
    const saved = (await database.load('control-row')).job!;
    const acknowledgement = automationJobControlReturnedText({ kind: 'pause', requested: 'pause' }, automationJobSavedControlState(saved));
    await waitFor(() => { expect(latest().textContent).toContain(acknowledgement); });
    expect(row().textContent).toContain(acknowledgement);
    expect((within(row()).getByRole('button', { name: 'Resume', exact: true }) as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(close);
    expect(coordinator.requestJobControl).toHaveBeenCalledExactlyOnceWith('control-row', 'pause');
    act(() => { useAutomationJobsStore.setState({ jobs: [] }); });
    expect(document.querySelector('[data-automation-job="control-row"]')).toBeNull();
    expect(latest().textContent).toContain(acknowledgement);
  });

  it('shows an uncertain persisted pin and an observational saved-state capture without repeating the write', async () => {
    await seed();
    coordinator.setJobPinned.mockImplementationOnce(async (id, pinned) => {
      const result = await database.setPinned(id, pinned);
      if (result.status === 'updated') useAutomationJobsStore.setState({ jobs: [result.job] });
      throw new Error('Notification failed after persistence.');
    });
    render(<AutomationJobsDialog open runnerConnected onOpenChange={() => undefined} />);
    fireEvent.click(within(row()).getByRole('button', { name: 'Pin', exact: true }));
    await waitFor(() => { expect(latest().textContent).toContain(AUTOMATION_JOB_CONTROL_OUTCOME_COPY.unconfirmed); });
    expect(automationJobsDatabase.load).not.toHaveBeenCalled();
    fireEvent.click(within(latest()).getByRole('button', { name: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.check, exact: true }));
    await waitFor(() => { expect(latest().textContent).toContain(AUTOMATION_JOB_CONTROL_OUTCOME_COPY.captured); });
    expect(latest().textContent).toContain(AUTOMATION_JOB_CONTROL_OUTCOME_COPY.priorUnconfirmed);
    expect(latest().textContent).toContain(AUTOMATION_JOB_CONTROL_OUTCOME_COPY.pinOn);
    expect(automationJobsDatabase.load).toHaveBeenCalledExactlyOnceWith('control-row');
    expect(coordinator.setJobPinned).toHaveBeenCalledExactlyOnceWith('control-row', true);
  });
});
