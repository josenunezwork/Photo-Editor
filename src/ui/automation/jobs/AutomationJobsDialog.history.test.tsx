// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { JOB_OUTCOME_COPY } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { createInteractiveAgentRunJobPlan, type AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import * as library from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { whenText } from '@/lib/shell/timeFormat';
import { groupActivityHistory } from './activityHistory';
import { AutomationJobsDialog } from './AutomationJobsDialog';
import { ACTIVITY_COPY } from './automationJobsCopy';

vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({ useAutomationJobCoordinator: () => ({ markJobReviewed: vi.fn(), requestJobControl: vi.fn(), setJobNotBefore: vi.fn(), setJobPinned: vi.fn() }) }));
vi.mock('./AutomationJobCriticDisclosure', () => ({ default: () => null, useAutomationJobTerminalCriticSummary: () => null }));

const initialJobs = useAutomationJobsStore.getState();
const initialLibrary = useLibraryStore.getState();
const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
const project: LibraryProject = { id: 'project-1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] };

interface RunOptions {
  readonly name?: string;
  readonly projectId?: string;
  readonly kind?: 'project-method-v1' | 'project-batch-v1';
  readonly status?: 'succeeded' | 'cancelled';
  readonly done?: number;
  readonly needsCheck?: number;
  readonly total?: number;
}
function run(id: string, endedAt: number, { name = 'Clean White', projectId = project.id, kind = 'project-method-v1',
  status = 'succeeded', done = 9, needsCheck = 0, total = done + needsCheck }: RunOptions = {}): AutomationJobRecord {
  return {
    schemaVersion: 1, id, dedupeKey: id, createdAt: endedAt - 10, updatedAt: endedAt, pinned: false, status, lease: null,
    outcome: status === 'succeeded' ? { kind: status, completedAt: endedAt } : { kind: status, completedAt: endedAt, reason: null },
    plan: { schemaVersion: 1, kind, recipeId: 'look', recipeVersion: '1',
      recipeSnapshot: { id: 'look', name, description: '', loop: 'product-cleanup', tags: [], steps: [] },
      target: { kind: 'project', projectId, projectName: 'Catalogue' }, parameters: {}, attachments: [], steps: [] },
    attempts: [], steps: [], artifacts: [], control: { kind: 'none' }, nextEventSequence: 0, fencingEpoch: 0,
    batchSummary: { total, completed: done + needsCheck, processed: done, skipped: needsCheck, needsCheck, exported: 0,
      nextOrdinal: done + needsCheck, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' },
  } as AutomationJobRecord;
}
const row = (id: string) => document.querySelector<HTMLElement>(`[data-automation-job="${id}"]`)!;
function open(jobs: AutomationJobRecord[], props: Partial<Parameters<typeof AutomationJobsDialog>[0]> = {}) {
  useAutomationJobsStore.setState({ jobs });
  return render(<AutomationJobsDialog open runnerConnected onOpenChange={() => undefined} onOpenProject={() => undefined} {...props} />);
}

beforeEach(() => {
  vi.stubGlobal('CSS', { ...globalThis.CSS, escape: (value: string) => value });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  useAutomationJobsStore.setState({ ...initialJobs, hydrationState: 'ready', jobs: [], hydrate: vi.fn(async () => undefined), refresh: vi.fn(async () => true) });
  useLibraryStore.setState({ ...initialLibrary, hydrated: true, hydrationStatus: 'ready', projects: [project] });
  vi.spyOn(library, 'loadProjectsStrict').mockResolvedValue([project]);
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  if (scrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoView);
  else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  useAutomationJobsStore.setState(initialJobs); useLibraryStore.setState(initialLibrary);
});

it('folds repeats of one Look on one project, and nothing else', () => {
  const checkpoint = (id: string) => ({ ...run(id, 10), plan: createInteractiveAgentRunJobPlan() }) as AutomationJobRecord;
  const groups = groupActivityHistory([
    run('new', 90), run('other-look', 80, { name: 'Soft Grey' }), run('old', 70), run('other-project', 60, { projectId: 'project-2' }),
    run('steps', 50, { kind: 'project-batch-v1' }), checkpoint('checkpoint-1'), checkpoint('checkpoint-2'),
  ]);
  expect(groups.map(group => [group.latest.id, group.earlier.map(job => job.id)])).toEqual([
    ['new', ['old']], ['other-look', []], ['other-project', []], ['steps', []], ['checkpoint-1', []], ['checkpoint-2', []],
  ]);
  expect(ACTIVITY_COPY.earlierRuns(1, 0)).toBe('1 earlier run');
  expect(ACTIVITY_COPY.earlierRuns(4, 2)).toBe('4 earlier runs · 2 need you');
});

it('shows five runs of one Look as the newest run and a closed "4 earlier runs", each older row headed by its time', () => {
  open([5, 4, 3, 2, 1].map(n => run(`run-${n.toString()}`, n * 1_000, { needsCheck: n === 2 ? 3 : 0 })));
  expect(screen.getAllByText(ACTIVITY_COPY.lookInProject('Clean White', 'Catalogue'))[0]?.closest('[data-automation-job]')).toBe(row('run-5'));
  expect(row('run-5').closest('details')).toBeNull();
  const summary = screen.getByText('4 earlier runs · 1 needs you');
  const folded = summary.closest('details')!;
  expect(folded.open).toBe(false);
  expect([...folded.querySelectorAll('[data-automation-job]')].map(node => node.getAttribute('data-automation-job')))
    .toEqual(['run-4', 'run-3', 'run-2', 'run-1']);
  fireEvent.click(summary);
  expect(folded.open).toBe(true);
  const older = within(row('run-2'));
  expect(older.getByRole('heading').textContent).toBe(`${ACTIVITY_COPY.lookInProject('Clean White', 'Catalogue')}, ${whenText(2_000)}`);
  expect(older.getByRole('button', { name: JOB_OUTCOME_COPY.reviewMethodResults })).toBeTruthy();
});

it('opens the fold when a request points at an older run, so its row can take focus', async () => {
  open([run('newest', 2_000), run('older', 1_000)], { exactTarget: { jobId: 'older', requestToken: 'token' } });
  await waitFor(() => { expect(document.activeElement).toBe(row('older')); });
  expect(row('older').closest('details')?.open).toBe(true);
});

it('says how many photos a stopped run never reached, and why a run whose project is gone has no Review Results', () => {
  open([run('stopped', 2_000, { status: 'cancelled', done: 3, total: 40 }), run('orphan', 1_000, { projectId: 'deleted' })]);
  expect(within(row('stopped')).getByText('Stopped · 3 done · 37 not reached')).toBeTruthy();
  expect(within(row('orphan')).getByText('Project no longer available')).toBeTruthy();
  expect(within(row('orphan')).queryByRole('button', { name: JOB_OUTCOME_COPY.reviewMethodResults })).toBeNull();
});

it('shows ended recorded steps as one compact line: no progress bar and no sentence said twice', () => {
  const steps = run('steps', 1_000, { kind: 'project-batch-v1', done: 9 });
  open([steps]);
  expect(within(row('steps')).queryByRole('progressbar')).toBeNull();
  expect(within(row('steps')).getAllByText('9 done')).toHaveLength(1);
  expect(within(row('steps')).getByText(whenText(1_000))).toBeTruthy();
  cleanup();
  open([{ ...steps, status: 'cancelled', outcome: { kind: 'cancelled', completedAt: 1_000, reason: null } } as AutomationJobRecord]);
  expect(within(row('steps')).getByText('Stopped · 9 done')).toBeTruthy();
  expect(within(row('steps')).queryByRole('progressbar')).toBeNull();
});

it('names the project on recorded steps too, and keeps the solid button for runs that need you', () => {
  const steps = run('steps', 1_000, { kind: 'project-batch-v1', name: 'Web Sizes' });
  const failed = { ...run('failed', 2_000, { kind: 'project-batch-v1', name: 'Square Crop' }), status: 'failed',
    outcome: { kind: 'failed', completedAt: 2_000, error: 'Stopped.' } } as AutomationJobRecord;
  open([steps, failed]);
  expect(within(row('steps')).getByRole('heading', { name: 'Web Sizes in Catalogue' })).toBeTruthy();
  const button = (id: string) => within(row(id)).getByRole('button', { name: ACTIVITY_COPY.openProject });
  expect(row('failed').closest('[data-automation-jobs-section]')?.getAttribute('data-automation-jobs-section')).toBe('attention');
  expect(button('failed').className).toContain('bg-action');
  expect(button('steps').className).not.toContain('bg-action');
});

it('puts a Look’s few actions straight in More, with how long the run took', () => {
  const look = { ...run('look', 100_000), attempts: [{ status: 'succeeded', number: 1, ownerId: 'tab', fencingEpoch: 1, startedAt: 10_000, endedAt: 100_000, error: null }] } as unknown as AutomationJobRecord;
  open([look]);
  const more = row('look').querySelector<HTMLElement>('[data-automation-job-more]')!;
  expect(more.hasAttribute('data-automation-job-more-inline')).toBe(true);
  expect(within(more).getByRole('button', { name: ACTIVITY_COPY.openProject }).closest('details')).toBe(more);
  expect(within(more).getByRole('button', { name: ACTIVITY_COPY.moreActions }).closest('details')).toBe(more);
  expect(within(more).getByText(/ · took 1 min 30 s$/u)).toBeTruthy();
});

it('offers search only once History is long, and Escape clears the search before it closes Activity', () => {
  const looks = (count: number) => Array.from({ length: count }, (_, index) => run(`run-${index.toString()}`, 1_000 + index, { name: `Look ${index.toString()}` }));
  open(looks(5));
  expect(screen.queryByRole('searchbox')).toBeNull();
  cleanup();
  const onOpenChange = vi.fn();
  open(looks(6), { onOpenChange });
  const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search Activity' });
  search.focus();
  fireEvent.change(search, { target: { value: 'look 3' } });
  expect([...document.querySelectorAll('[data-automation-job]')].map(node => node.getAttribute('data-automation-job'))).toEqual(['run-3']);
  fireEvent.keyDown(search, { key: 'Escape' });
  expect(search.value).toBe('');
  expect(document.activeElement).toBe(search);
  expect(onOpenChange).not.toHaveBeenCalled();
  fireEvent.keyDown(search, { key: 'Escape' });
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('draws Stop as a quiet button like Pause beside it; its confirm carries the warning', () => {
  const queued = { ...run('queued', 1_000, { kind: 'project-batch-v1' }), status: 'queued', outcome: null } as AutomationJobRecord;
  open([queued]);
  const stop = within(row('queued')).getByRole('button', { name: 'Stop' });
  const pause = within(row('queued')).getByRole('button', { name: 'Pause' });
  expect(stop.className).toBe(pause.className);
  fireEvent.click(stop);
  expect(screen.getByRole('alertdialog')).toBeTruthy();
});
