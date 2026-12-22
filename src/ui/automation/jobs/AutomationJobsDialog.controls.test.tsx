// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutomationJobsDatabase, automationJobsDatabase, type AutomationJobMutationResult } from '@/lib/automation/project/jobs/database';
import * as library from '@/lib/library/libraryDb';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { LibraryProject } from '@/lib/library/types';
import { JOB_OUTCOME_COPY } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { useLibraryStore } from '@/state/libraryStore';

import { ACTIVITY_COPY } from './automationJobsCopy';
import { AutomationJobsDialog, activityJobsForProject } from './AutomationJobsDialog';
import { AUTOMATION_JOB_CONTROL_OUTCOME_COPY, automationJobControlReturnedText } from './automationJobControlOutcomeCopy';
import { AUTOMATION_JOB_TARGET_RESULTS_COPY } from './automationJobTargetResultsCopy';
import { automationJobSavedControlState } from './automationJobControlOutcomes';
import { AUTOMATION_JOB_REVIEW_FIRST_COPY, automationJobInterruptedMessage } from './automationJobsDialogModel';

const coordinator = vi.hoisted(() => ({
  markJobReviewed: vi.fn<(id: string) => Promise<AutomationJobMutationResult>>(),
  requestJobControl: vi.fn<(id: string, action: 'pause' | 'cancel' | 'resume') => Promise<AutomationJobMutationResult>>(),
  setJobNotBefore: vi.fn(),
  setJobPinned: vi.fn<(id: string, pinned: boolean) => Promise<AutomationJobMutationResult>>(),
}));
vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({ useAutomationJobCoordinator: () => coordinator }));
vi.mock('./AutomationJobCriticDisclosure', () => ({ default: () => null, useAutomationJobTerminalCriticSummary: () => null }));

const initialJobs = useAutomationJobsStore.getState();
const initialLibrary = useLibraryStore.getState();
let database: AutomationJobsDatabase;
let scrollIntoViewDescriptor: PropertyDescriptor | undefined;
function held() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => { resolve = yes; });
  return { promise, resolve };
}
async function seed(id = 'control-row') {
  await database.submit({ id, dedupeKey: id, plan: {
    schemaVersion: 1, kind: 'project-batch-v1', recipeId: 'control-test', recipeVersion: '1',
    recipeSnapshot: { id: 'control-test', name: 'Control Test', description: 'Local control fixture.',
      loop: 'proofing-handoff', tags: [], steps: [{ type: 'operator-note', note: 'Observe controls.' }] },
    target: { kind: 'project', projectId: 'project-1', projectName: 'Control Project' }, parameters: {},
    attachments: [{ kind: 'project-document', id: 'target-1', name: 'Target', projectId: 'project-1', documentRefId: 'document-1' }],
    steps: [{ id: 'observe', label: 'Observe', sideEffect: 'none' }],
  } });
  const saved = (await database.load(id)).job;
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
  coordinator.requestJobControl.mockReset(); coordinator.setJobPinned.mockReset(); coordinator.markJobReviewed.mockReset();
  vi.stubGlobal('CSS', { ...globalThis.CSS, escape: (value: string) => value });
  scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  useAutomationJobsStore.setState({ ...initialJobs, hydrationState: 'ready', jobs: [],
    hydrate: vi.fn(async () => undefined), refresh: vi.fn(async () => true) });
  useLibraryStore.setState({ ...initialLibrary, hydrated: true, hydrationStatus: 'ready', projects: [] });
  vi.spyOn(library, 'loadProjectsStrict').mockResolvedValue([]);
  vi.spyOn(library, 'loadProjectStrict').mockResolvedValue(null);
  vi.spyOn(automationJobsDatabase, 'load').mockImplementation((id) => database.load(id));
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  if (scrollIntoViewDescriptor) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoViewDescriptor);
  else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  useAutomationJobsStore.setState(initialJobs); useLibraryStore.setState(initialLibrary);
});

async function attentionJob(id: string, status: 'failed' | 'interrupted') {
  await seed(id);
  const claim = await database.claim(id, 'native-review-test', 1000);
  if (claim.status !== 'claimed') throw new Error('Fixture was not claimed.');
  await database.updateStep(id, claim.fence, 'observe', { status: 'running' });
  const result = await database.transition(id, claim.fence, { status, error: 'Native step completion is unconfirmed.' });
  if (result.status !== 'updated') throw new Error('Fixture was not interrupted.');
  return result.job;
}

async function mountHeldAcknowledgement() {
  const interrupted = await attentionJob('reviewed-row', 'interrupted');
  const next = await attentionJob('next-attention', 'failed');
  useAutomationJobsStore.setState({ jobs: [interrupted, next] });
  const release = held();
  coordinator.markJobReviewed.mockImplementationOnce(async (id) => {
    const result = await database.markAttentionReviewed(id);
    useAutomationJobsStore.setState({ jobs: (await database.list()).jobs });
    await release.promise;
    return result;
  });
  const view = render(<AutomationJobsDialog open runnerConnected onOpenChange={() => undefined} />);
  const entry = within(document.querySelector<HTMLElement>('[data-automation-job="reviewed-row"]')!);
  fireEvent.click(entry.getByText(ACTIVITY_COPY.more));
  const trigger = entry.getByRole('button', { name: 'Acknowledge Alert' });
  trigger.focus();
  fireEvent.click(trigger);
  await waitFor(() => { expect(trigger.isConnected).toBe(false); });
  return { interrupted, release, view };
}

describe('native acknowledgement presentation', () => {
  it('hands focus to the next attention row after a native row move and same-node ref replay', async () => {
    const { interrupted, release } = await mountHeldAcknowledgement();
    await act(async () => { release.resolve(); await release.promise; });
    await waitFor(() => {
      expect(document.activeElement).toBe(document.querySelector('[data-automation-job="next-attention"]'));
    });
    const saved = (await database.load(interrupted.id)).job!;
    expect(saved.attentionReviewedAt).toBeDefined();
    expect({ ...saved, attentionReviewedAt: undefined, updatedAt: interrupted.updatedAt })
      .toEqual({ ...interrupted, attentionReviewedAt: undefined });
    expect(coordinator.markJobReviewed).toHaveBeenCalledExactlyOnceWith(interrupted.id);
  });

  it.each(['close', 'unmount'] as const)('retires a held acknowledgement on %s before native settlement', async (departure) => {
    const { interrupted, release, view } = await mountHeldAcknowledgement();
    if (departure === 'close') view.rerender(<AutomationJobsDialog open={false} runnerConnected onOpenChange={() => undefined} />);
    else view.unmount();
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull(); });
    const outside = document.createElement('input');
    document.body.append(outside); outside.focus();
    await act(async () => { release.resolve(); await release.promise; });
    expect(document.activeElement).toBe(outside);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((await database.load(interrupted.id)).job?.attentionReviewedAt).toBeDefined();
    outside.remove();
  });
});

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
    fireEvent.click(within(oldRow).getByRole('button', { name: 'Pause' }));
    await waitFor(() => { expect(within(row()).getByRole('button', { name: 'Resume' })).toBeTruthy(); });
    expect(oldRow.isConnected).toBe(false);
    expect((within(row()).getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(row()).getByRole('button', { name: 'Stop' }) as HTMLButtonElement).disabled).toBe(false);
    expect(latest().textContent).toContain(AUTOMATION_JOB_CONTROL_OUTCOME_COPY.latestHeading);
    const close = screen.getByRole('button', { name: ACTIVITY_COPY.close });
    close.focus();
    await act(async () => { release.resolve(); await release.promise; });
    const saved = (await database.load('control-row')).job!;
    const acknowledgement = automationJobControlReturnedText({ kind: 'pause', requested: 'pause' }, automationJobSavedControlState(saved));
    await waitFor(() => { expect(latest().textContent).toContain(acknowledgement); });
    expect(row().textContent).toContain(acknowledgement);
    expect((within(row()).getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(false);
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
    const entry = within(row());
    expect(entry.getByRole('button', { name: ACTIVITY_COPY.moreActions }).closest('details')?.open).toBe(false);
    fireEvent.click(entry.getByText(ACTIVITY_COPY.more));
    fireEvent.keyDown(entry.getByRole('button', { name: ACTIVITY_COPY.moreActions }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }));
    await waitFor(() => { expect(latest().textContent).toContain(AUTOMATION_JOB_CONTROL_OUTCOME_COPY.unconfirmed); });
    expect(automationJobsDatabase.load).not.toHaveBeenCalled();
    fireEvent.click(within(latest()).getByRole('button', { name: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.check }));
    await waitFor(() => { expect(latest().textContent).toContain(AUTOMATION_JOB_CONTROL_OUTCOME_COPY.captured); });
    expect(latest().textContent).toContain(AUTOMATION_JOB_CONTROL_OUTCOME_COPY.priorUnconfirmed);
    expect(latest().textContent).toContain(AUTOMATION_JOB_CONTROL_OUTCOME_COPY.pinOn);
    expect(automationJobsDatabase.load).toHaveBeenCalledExactlyOnceWith('control-row');
    expect(coordinator.setJobPinned).toHaveBeenCalledExactlyOnceWith('control-row', true);
  });
});

it('opens the exact look results, includes Look runs in project activity, and clears the scope with Show All Projects', async () => {
  const recipe = await seed('local-recipe');
  const otherRecipe = { ...recipe, id: 'other-recipe',
    plan: { ...recipe.plan, target: { kind: 'project' as const, projectId: 'project-2' } } };
  const look = { ...recipe, id: 'catalogue-look', plan: { ...recipe.plan, kind: 'project-method-v1' as const },
    batchSummary: { ...recipe.batchSummary!, completed: 3, total: 10 } };
  const project: LibraryProject = { id: 'project-1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] };
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [recipe, look, otherRecipe] });

  expect(activityJobsForProject([recipe, look, otherRecipe], project.id).map(entry => entry.id))
    .toEqual([recipe.id, look.id]);

  const onOpenProject = vi.fn();
  const onClearProjectScope = vi.fn();
  const props = { open: true, onOpenChange: vi.fn(), onOpenProject, onClearProjectScope };
  const { rerender } = render(<AutomationJobsDialog {...props} />);
  const lookRow = within(document.querySelector<HTMLElement>('[data-automation-job="catalogue-look"]')!);
  expect(lookRow.getByRole('heading', { name: ACTIVITY_COPY.lookInProject(look.plan.recipeSnapshot.name, project.name) })).toBeTruthy();
  expect(lookRow.getByRole('button', { name: ACTIVITY_COPY.openProject }).closest('details')?.open).toBe(false);
  fireEvent.click(lookRow.getByText(ACTIVITY_COPY.more));
  fireEvent.click(lookRow.getByRole('button', { name: ACTIVITY_COPY.openProject }));
  expect(onOpenProject).toHaveBeenLastCalledWith(project.id);
  fireEvent.click(lookRow.getByRole('button', { name: JOB_OUTCOME_COPY.reviewMethodResults }));
  expect(onOpenProject).toHaveBeenLastCalledWith(project.id, look.id);

  rerender(<AutomationJobsDialog {...props} recipeHistoryProjectId={project.id} />);
  expect(screen.getByText(ACTIVITY_COPY.recipeHistory(project.name))).toBeTruthy();
  expect([...document.querySelectorAll('[data-automation-job]')].map(row => row.getAttribute('data-automation-job')))
    .toEqual([look.id, recipe.id]);

  const showAll = screen.getByRole('button', { name: ACTIVITY_COPY.showAllProjects });
  fireEvent.click(showAll);
  expect(onClearProjectScope).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: ACTIVITY_COPY.showAllProjects })).toBeNull();
  expect([...document.querySelectorAll('[data-automation-job]')].map(row => row.getAttribute('data-automation-job')))
    .toEqual([look.id, recipe.id, otherRecipe.id]);

  // Reopening the dialog for the same project re-applies the project scope.
  rerender(<AutomationJobsDialog {...props} open={false} recipeHistoryProjectId={project.id} />);
  rerender(<AutomationJobsDialog {...props} open recipeHistoryProjectId={project.id} />);
  expect(screen.getByRole('button', { name: ACTIVITY_COPY.showAllProjects })).toBeTruthy();
  expect([...document.querySelectorAll('[data-automation-job]')].map(row => row.getAttribute('data-automation-job')))
    .toEqual([look.id, recipe.id]);
});

it('shows a running look’s progress, Review Results and Pause, then More holding Stop first', async () => {
  const recipe = await seed();
  const project = { id: 'project-1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] };
  const claim = await database.claim(recipe.id, 'activity-layout-test', 1000);
  if (claim.status !== 'claimed') throw new Error('Fixture was not claimed.');
  const look = { ...claim.job, plan: { ...recipe.plan, kind: 'project-method-v1' as const,
    recipeSnapshot: { ...recipe.plan.recipeSnapshot, name: 'White Catalogue' } },
    batchSummary: { ...recipe.batchSummary!, completed: 4, total: 10 } };
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [look] });
  render(<AutomationJobsDialog open runnerConnected onOpenChange={vi.fn()} onOpenProject={vi.fn()} />);

  const entry = within(row());
  expect(entry.getByRole('heading', { name: ACTIVITY_COPY.applyingLook('White Catalogue', 'Catalogue') })).toBeTruthy();
  const progress = entry.getByRole('progressbar');
  expect(entry.getByText(progress.getAttribute('aria-label')!, { exact: true })).toBeTruthy();
  expect(progress.getAttribute('aria-valuenow')).toBe('4');
  expect(entry.getAllByRole('button').filter(button => !button.closest('details')).map(button => button.textContent)).toEqual([
    JOB_OUTCOME_COPY.reviewMethodResults, ACTIVITY_COPY.pause,
  ]);
  const pause = entry.getByRole('button', { name: ACTIVITY_COPY.pauseLook });
  expect(pause.getAttribute('title')).toBe(ACTIVITY_COPY.pauseLook);
  const actions = entry.getByRole('group', { name: 'Activity actions' });
  const more = row().querySelector<HTMLElement>('[data-automation-job-more]')!;
  expect(actions.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // Stop ends More, pushed apart from the plain actions, and is the only button there that ends a run.
  const inMore = [...more.querySelectorAll<HTMLElement>('[data-automation-job-more-actions] button')];
  expect(inMore.map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual([
    ACTIVITY_COPY.openProject, ACTIVITY_COPY.moreActions, 'Stop',
  ]);
  expect(inMore[2]?.className).toContain('ml-auto');
  expect(screen.queryByRole('region', { name: 'Activity summary' })).toBeNull();
  const privacy = screen.getByRole('region', { name: 'Local automation privacy' });
  expect(within(privacy).getByText(ACTIVITY_COPY.savedOnDevice)).toBeTruthy();
  expect(within(privacy).getByText(ACTIVITY_COPY.privacy).closest('details')?.open).toBe(false);
  fireEvent.click(within(privacy).getByText(ACTIVITY_COPY.learnMore));
  expect(within(privacy).getByText(ACTIVITY_COPY.privacy).closest('details')?.open).toBe(true);

  act(() => useAutomationJobsStore.setState({ jobs: [look, { ...recipe, id: 'queued-recipe' }] }));
  expect(screen.getByRole('region', { name: 'Activity summary' }).textContent)
    .toBe(ACTIVITY_COPY.runningCount(1) + ACTIVITY_COPY.queuedCount(1));
});

it('offers the project, not results, for a queued look that has not done a photo', async () => {
  const recipe = await seed();
  const plan = { ...recipe.plan, kind: 'project-method-v1' as const };
  const project = { id: 'project-1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] };
  useLibraryStore.setState({ projects: [project] });
  const onOpenProject = vi.fn();
  const queued = { ...recipe, plan, batchSummary: { ...recipe.batchSummary!, completed: 0, total: 10 } };
  useAutomationJobsStore.setState({ jobs: [queued] });
  render(<AutomationJobsDialog open runnerConnected onOpenChange={vi.fn()} onOpenProject={onOpenProject} />);
  expect(within(row()).queryByRole('button', { name: JOB_OUTCOME_COPY.reviewMethodResults })).toBeNull();
  // One Open Project, in the row; More does not repeat it.
  fireEvent.click(within(row()).getByRole('button', { name: ACTIVITY_COPY.openProject }));
  expect(onOpenProject).toHaveBeenLastCalledWith(project.id);

  // Paused part way and queued again: the photos it did can be reviewed.
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...queued, batchSummary: { ...queued.batchSummary, completed: 3 } }] }));
  fireEvent.click(within(row()).getByRole('button', { name: JOB_OUTCOME_COPY.reviewMethodResults }));
  expect(onOpenProject).toHaveBeenLastCalledWith(project.id, queued.id);
});

it('uses desktop 28/32 px rhythm on Activity action buttons and Cancel instead of bare min-h-11', async () => {
  const recipe = await seed();
  const claim = await database.claim(recipe.id, 'activity-rhythm-test', 1000);
  if (claim.status !== 'claimed') throw new Error('Fixture was not claimed.');
  useAutomationJobsStore.setState({ jobs: [claim.job] });
  render(<AutomationJobsDialog open runnerConnected onOpenChange={vi.fn()} onOpenProject={vi.fn()} />);

  const buttons = screen.getAllByRole('button');
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons) {
    const tokens = button.className.split(/\s+/);
    expect(tokens).not.toContain('min-h-11');
    expect(tokens).not.toContain('h-11');
    expect(tokens.some(token => token === 'min-h-7' || token === 'min-h-8' || token === 'h-7')).toBe(true);
  }
});

it('says an interrupted run is unconfirmed in one notice', async () => {
  const interrupted = await attentionJob('one-notice', 'interrupted');
  const project: LibraryProject = { id: 'project-1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] };
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [interrupted] });
  render(<AutomationJobsDialog open runnerConnected onOpenChange={vi.fn()} onOpenProject={vi.fn()} />);
  const notices = within(document.querySelector<HTMLElement>('[data-automation-job="one-notice"]')!).getByRole('list', { name: 'Notices' });
  expect(within(notices).getAllByRole('listitem').map(item => item.textContent))
    .toEqual([`${automationJobInterruptedMessage(interrupted)!} ${AUTOMATION_JOB_REVIEW_FIRST_COPY}`]);
});

it('shows a finished recorded-steps run in History as the same compact row as a look, opening its project', async () => {
  const base = await seed('steps-run');
  const project: LibraryProject = { id: 'project-1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] };
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [{ ...base, status: 'succeeded', lease: null, outcome: { kind: 'succeeded', completedAt: 5 }, updatedAt: 5,
    batchSummary: { ...base.batchSummary!, total: 40, completed: 40, processed: 38, skipped: 2, exported: 38, activeOrdinal: null } }] });
  const onOpenProject = vi.fn();
  render(<AutomationJobsDialog open runnerConnected onOpenChange={vi.fn()} onOpenProject={onOpenProject} />);
  const element = document.querySelector<HTMLElement>('[data-automation-job="steps-run"]')!;
  expect(element.getAttribute('data-automation-job-compact')).toBe('true');
  expect(within(element).getByText('38 done · 2 skipped · 38 exported')).toBeTruthy();
  expect(within(element).queryByRole('button', { name: JOB_OUTCOME_COPY.reviewMethodResults })).toBeNull();
  fireEvent.click(within(element).getByRole('button', { name: ACTIVITY_COPY.openProject }));
  expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('project-1');
});

it('renders finished Look runs as compact rows with non-zero counts, one quiet Review each, and a dot where photos need you', async () => {
  const base = await seed('look-base');
  const project: LibraryProject = { id: 'project-1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] };
  const makeLook = (
    id: string,
    updatedAt: number,
    name: string,
    projectId: string,
    summary: { total: number; completed: number; processed: number; skipped: number; needsCheck?: number },
  ) => ({
    ...base,
    id,
    dedupeKey: id,
    createdAt: updatedAt - 10,
    updatedAt,
    status: 'succeeded' as const,
    lease: null,
    outcome: { kind: 'succeeded' as const, completedAt: updatedAt },
    plan: {
      ...base.plan,
      kind: 'project-method-v1' as const,
      recipeSnapshot: { ...base.plan.recipeSnapshot, name },
      target: { kind: 'project' as const, projectId, projectName: projectId === 'project-1' ? 'Catalogue' : 'Deleted' },
    },
    batchSummary: {
      ...base.batchSummary!,
      ...summary,
      exported: 0,
      nextOrdinal: summary.total,
      activeOrdinal: null,
      activeTimeMs: null,
    },
  });

  const deletedNeedsYou = makeLook('look-deleted', 5000, 'Archived Look', 'project-missing', {
    total: 4, completed: 4, processed: 2, skipped: 2, needsCheck: 2,
  });
  const newestAllDone = makeLook('look-clean', 4000, 'Clean Look', 'project-1', {
    total: 9, completed: 9, processed: 9, skipped: 0, needsCheck: 0,
  });
  const newestNeedsYou = makeLook('look-needs-1', 3000, 'Main Look', 'project-1', {
    total: 9, completed: 9, processed: 3, skipped: 6, needsCheck: 6,
  });
  const olderNeedsYou = makeLook('look-needs-2', 2000, 'Older Look', 'project-1', {
    total: 5, completed: 5, processed: 4, skipped: 1, needsCheck: 1,
  });

  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [deletedNeedsYou, newestAllDone, newestNeedsYou, olderNeedsYou] });
  const onOpenProject = vi.fn();
  render(<AutomationJobsDialog open runnerConnected onOpenChange={vi.fn()} onOpenProject={onOpenProject} />);

  const cleanRow = document.querySelector<HTMLElement>('[data-automation-job="look-clean"]')!;
  const mainRow = document.querySelector<HTMLElement>('[data-automation-job="look-needs-1"]')!;
  const olderRow = document.querySelector<HTMLElement>('[data-automation-job="look-needs-2"]')!;
  const deletedRow = document.querySelector<HTMLElement>('[data-automation-job="look-deleted"]')!;

  for (const element of [deletedRow, cleanRow, mainRow, olderRow]) {
    expect(element.getAttribute('data-automation-job-compact')).toBe('true');
    expect(within(element).queryByRole('progressbar')).toBeNull();
    expect(element.textContent).not.toContain('Done:');
    expect(element.textContent).not.toContain('Need you');
    expect(element.textContent).not.toContain('9 of 9 photos');
    expect(element.textContent).not.toContain('0 Skipped');
    expect(element.textContent).not.toContain('Skipped');
  }

  expect(within(cleanRow).getByText('9 done')).toBeTruthy();
  expect(within(mainRow).getByText('3 done · 6 need you')).toBeTruthy();
  expect(within(olderRow).getByText('4 done · 1 needs you')).toBeTruthy();
  expect(within(deletedRow).getByText('2 done · 2 need you')).toBeTruthy();

  expect(within(deletedRow).queryByRole('button', { name: JOB_OUTCOME_COPY.reviewMethodResults })).toBeNull();
  const cleanReview = within(cleanRow).getByRole('button', { name: JOB_OUTCOME_COPY.reviewMethodResults });
  const mainReview = within(mainRow).getByRole('button', { name: JOB_OUTCOME_COPY.reviewMethodResults });
  const olderReview = within(olderRow).getByRole('button', { name: JOB_OUTCOME_COPY.reviewMethodResults });

  for (const review of [cleanReview, mainReview, olderReview]) {
    expect(review.className).toContain('bg-button-fill');
    expect(review.className).not.toContain('bg-action');
  }
  expect([deletedRow, cleanRow, mainRow, olderRow].map(element => element.querySelector('[data-activity-needs-you]') !== null))
    .toEqual([true, false, true, true]);

  fireEvent.click(mainReview);
  expect(onOpenProject).toHaveBeenCalledWith('project-1', 'look-needs-1');

  const details = mainRow.querySelector<HTMLDetailsElement>('[data-automation-job-more]')!;
  expect(details.open).toBe(false);
  fireEvent.click(within(mainRow).getByText(ACTIVITY_COPY.more));
  expect(details.open).toBe(true);
  expect(within(details).getByRole('button', { name: ACTIVITY_COPY.openProject })).toBeTruthy();
  expect(within(details).getByRole('button', { name: ACTIVITY_COPY.moreActions })).toBeTruthy();
});

it('keeps a thin progress bar and bare counts on a running Look row', async () => {
  const recipe = await seed('look-running');
  const project: LibraryProject = { id: 'project-1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] };
  const claim = await database.claim(recipe.id, 'running-compact-test', 1000);
  if (claim.status !== 'claimed') throw new Error('Fixture was not claimed.');
  const look = {
    ...claim.job,
    plan: {
      ...recipe.plan,
      kind: 'project-method-v1' as const,
      recipeSnapshot: { ...recipe.plan.recipeSnapshot, name: 'White Catalogue' },
    },
    batchSummary: { ...recipe.batchSummary!, completed: 4, total: 9 },
  };
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [look] });
  render(<AutomationJobsDialog open runnerConnected onOpenChange={vi.fn()} onOpenProject={vi.fn()} />);

  const element = document.querySelector<HTMLElement>('[data-automation-job="look-running"]')!;
  expect(element.getAttribute('data-automation-job-compact')).toBe('true');
  expect(within(element).getByText('4 of 9')).toBeTruthy();
  const bar = within(element).getByRole('progressbar');
  expect(bar.className).toContain('h-1');
  expect(bar.getAttribute('aria-label')).toBe('4 of 9');
});

describe('Activity row action grouping', () => {
  it('fills one action, leaves the rest plain, and folds record keeping into the More actions menu', async () => {
    useAutomationJobsStore.setState({ jobs: [await attentionJob('control-row', 'failed')] });
    render(<AutomationJobsDialog open runnerConnected onOpenChange={() => undefined} />);
    const entry = within(row());
    fireEvent.click(entry.getByText(ACTIVITY_COPY.more));
    const acknowledge = entry.getByRole('button', { name: 'Acknowledge Alert' });
    const review = entry.getByRole('button', { name: AUTOMATION_JOB_TARGET_RESULTS_COPY.review });
    const trigger = entry.getByRole('button', { name: ACTIVITY_COPY.moreActions });
    const inMore = [...acknowledge.parentElement!.querySelectorAll('button')];
    expect(inMore[0]).toBe(review);
    expect(inMore.at(-1)).toBe(trigger);
    expect(inMore.filter(button => button.classList.contains('btn-quiet'))).toEqual([review]);
    expect(inMore.slice(1).every(button => button.classList.contains('btn-ghost'))).toBe(true);
    expect(acknowledge.parentElement?.textContent).toContain('Pin this run to keep it in Activity.');
    for (const name of ['Pin', AUTOMATION_JOB_CONTROL_OUTCOME_COPY.check]) expect(entry.queryByRole('button', { name })).toBeNull();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const items = within(await screen.findByRole('menu', { name: ACTIVITY_COPY.moreActions })).getAllByRole('menuitem').map(item => item.textContent);
    expect(items.slice(-2)).toEqual(['Pin', AUTOMATION_JOB_CONTROL_OUTCOME_COPY.check]);
    expect(items).toContain(AUTOMATION_JOB_TARGET_RESULTS_COPY.download);
  });
});
