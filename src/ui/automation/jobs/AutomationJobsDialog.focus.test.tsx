// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Dialog from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createInteractiveAgentRunJobPlan, type AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { AUTOMATION_JOB_TARGET_RESULTS_COPY } from './automationJobTargetResultsCopy';
import * as library from '@/lib/library/libraryDb';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';

import { ACTIVITY_COPY } from './automationJobsCopy';
import { AutomationJobsDialog } from './AutomationJobsDialog';

vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({
  useAutomationJobCoordinator: () => ({
    markJobReviewed: vi.fn(),
    requestJobControl: vi.fn(),
    setJobNotBefore: vi.fn(),
    setJobPinned: vi.fn(),
  }),
}));

vi.mock('./AutomationJobCriticDisclosure', () => ({
  default: () => null,
  useAutomationJobTerminalCriticSummary: () => null,
}));

type Deferred = {
  promise: Promise<boolean>;
  reject: (reason?: unknown) => void;
  resolve: (value: boolean) => void;
};

function deferred(): Deferred {
  let resolvePromise: ((value: boolean) => void) | undefined;
  let rejectPromise: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<boolean>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return {
    promise,
    reject: (reason) => rejectPromise?.(reason),
    resolve: (value) => resolvePromise?.(value),
  };
}

function recoveredJob(): AutomationJobRecord {
  return {
    schemaVersion: 1,
    id: 'recovered-job',
    dedupeKey: 'recovered-job',
    createdAt: 1,
    updatedAt: 2,
    pinned: false,
    plan: createInteractiveAgentRunJobPlan(),
    attempts: [],
    steps: [],
    artifacts: [],
    control: { kind: 'none' },
    nextEventSequence: 0,
    fencingEpoch: 0,
    status: 'succeeded',
    lease: null,
    outcome: { kind: 'succeeded', completedAt: 2 },
  };
}

function ExternalDialogPortal(): ReactNode {
  return (
    <Dialog.Root modal={false} open>
      <Dialog.Portal>
        <Dialog.Content aria-label="External dialog">
          <input aria-label="External dialog input" />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const initialJobs = useAutomationJobsStore.getState();
const initialLibrary = useLibraryStore.getState();
let scrollCalls: HTMLElement[];
let scrollIntoViewDescriptor: PropertyDescriptor | undefined;
let cssDescriptor: PropertyDescriptor | undefined;

const escapeCssIdentifier = (value: string): string =>
  value.replace(/[^a-zA-Z0-9_-]/g, (character) => `\\${character}`);

beforeEach(() => {
  cssDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  if (globalThis.CSS === undefined || typeof globalThis.CSS.escape !== 'function') {
    Object.defineProperty(globalThis, 'CSS', {
      configurable: true,
      value: { escape: escapeCssIdentifier },
    });
  }
  scrollCalls = [];
  scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value(this: HTMLElement) {
      scrollCalls.push(this);
    },
  });
  useAutomationJobsStore.setState({
    ...initialJobs,
    hydrationState: 'ready',
    jobs: [],
    error: null,
    refreshError: null,
    hydrate: vi.fn(async () => undefined),
  });
  useLibraryStore.setState({
    ...initialLibrary,
    hydrated: true,
    hydrationStatus: 'ready',
    projects: [],
  });
  vi.spyOn(library, 'loadProjectsStrict').mockResolvedValue([]);
  vi.spyOn(library, 'loadProjectStrict').mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  if (scrollIntoViewDescriptor) {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoViewDescriptor);
  } else {
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  }
  if (cssDescriptor) {
    Object.defineProperty(globalThis, 'CSS', cssDescriptor);
  } else {
    delete (globalThis as { CSS?: unknown }).CSS;
  }
  useAutomationJobsStore.setState(initialJobs);
  useLibraryStore.setState(initialLibrary);
});

async function mountFailedOpeningRefresh(extra: ReactNode = null) {
  const openingRefresh = deferred();
  const retryRefresh = deferred();
  const refresh = vi
    .fn<() => Promise<boolean>>()
    .mockReturnValueOnce(openingRefresh.promise)
    .mockReturnValueOnce(retryRefresh.promise);
  const onExactTargetResolved = vi.fn();
  useAutomationJobsStore.setState({ refresh });
  render(
    <>
      <AutomationJobsDialog
        exactTarget={{ jobId: 'recovered-job', requestToken: 'request-recovered' }}
        onExactTargetResolved={onExactTargetResolved}
        onOpenChange={() => undefined}
        open
        runnerConnected
      />
      {extra}
    </>,
  );
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  await act(async () => {
    useAutomationJobsStore.setState({ error: 'opening refresh failed' });
    openingRefresh.reject(new Error('opening refresh failed'));
  });
  const retry = await screen.findByRole('button', { name: 'Retry Loading Activity' });
  return { onExactTargetResolved, refresh, retry, retryRefresh };
}

describe('mounted exact Jobs target recovery', () => {
  it('focuses and scrolls the recovered exact row after a focused Retry', async () => {
    const { onExactTargetResolved, retry, retryRefresh } = await mountFailedOpeningRefresh();
    expect(document.querySelector('[data-automation-job="recovered-job"]')).toBeNull();

    retry.focus();
    expect(document.activeElement).toBe(retry);
    await act(async () => {
      fireEvent.click(retry);
      useAutomationJobsStore.setState({
        error: null,
        jobs: [recoveredJob()],
        refreshError: null,
      });
      retryRefresh.resolve(true);
    });

    await waitFor(() => {
      const row = document.querySelector<HTMLElement>('[data-automation-job="recovered-job"]');
      expect(row).not.toBeNull();
      expect(document.activeElement).toBe(row);
      expect(scrollCalls).toContain(row);
    });
    expect(onExactTargetResolved).toHaveBeenCalledOnce();
    expect(onExactTargetResolved).toHaveBeenCalledWith({
      jobId: 'recovered-job',
      requestToken: 'request-recovered',
    });
  });

  it.each([
    ['focus moved to an input', 'input'],
    ['the Retry control was clicked while another control stayed focused', 'close'],
  ] as const)('%s without revealing or consuming the exact target', async (_label, focusTarget) => {
    const { onExactTargetResolved, retry, retryRefresh } = await mountFailedOpeningRefresh();
    const dialog = screen.getByRole('dialog');
    const protectedFocus = focusTarget === 'input'
      ? Object.assign(document.createElement('input'), { type: 'text' })
      : screen.getByRole('button', { name: ACTIVITY_COPY.close });
    if (focusTarget === 'input') dialog.append(protectedFocus);
    protectedFocus.focus();
    expect(document.activeElement).toBe(protectedFocus);

    await act(async () => {
      fireEvent.click(retry);
      useAutomationJobsStore.setState({
        error: null,
        jobs: [recoveredJob()],
        refreshError: null,
      });
      retryRefresh.resolve(true);
    });

    const row = await screen.findByText('Interactive Agent Run');
    await waitFor(() => expect(document.activeElement).not.toBe(row.closest('[data-automation-job]')));
    expect(onExactTargetResolved).not.toHaveBeenCalled();
    expect(scrollCalls).not.toContain(row.closest('[data-automation-job]'));
  });

  it('does not steal focus from a nested modal rendered through an external portal', async () => {
    const { onExactTargetResolved, retry, retryRefresh } = await mountFailedOpeningRefresh(<ExternalDialogPortal />);
    const nestedInput = document.querySelector<HTMLInputElement>('input[aria-label="External dialog input"]');
    expect(nestedInput).not.toBeNull();
    if (!nestedInput) return;
    nestedInput.focus();
    expect(document.activeElement).toBe(nestedInput);

    await act(async () => {
      fireEvent.click(retry);
      useAutomationJobsStore.setState({
        error: null,
        jobs: [recoveredJob()],
        refreshError: null,
      });
      retryRefresh.resolve(true);
    });

    const row = await screen.findByText('Interactive Agent Run');
    await waitFor(() => expect(document.activeElement).not.toBe(row.closest('[data-automation-job]')));
    expect(onExactTargetResolved).not.toHaveBeenCalled();
    expect(scrollCalls).not.toContain(row.closest('[data-automation-job]'));
  });
});

it('replaces Activity with target review and returns focus to the job row on close', async () => {
  const job = recoveredJob();
  const second = { ...job, id: 'second-job' };
  useAutomationJobsStore.setState({ jobs: [job, second], refresh: vi.fn(async () => true) });
  const read = vi.spyOn(automationJobsDatabase, 'readTargetResultsSnapshot').mockImplementation(async jobId => ({ status: 'available',
    snapshot: { jobId, updatedAt: job.updatedAt, rows: [] } }));
  const onOpenChange = vi.fn();
  const onReturn = vi.fn();
  const view = render(<AutomationJobsDialog open runnerConnected onOpenChange={onOpenChange}
    exactTarget={{ jobId: job.id, requestToken: 'results', source: 'job-results' }}
    onReturnFromTargetResults={onReturn} />);
  await screen.findByRole('dialog', { name: AUTOMATION_JOB_TARGET_RESULTS_COPY.title });
  expect(document.querySelector('[data-automation-jobs-dialog]')).toBeNull();
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  view.rerender(<AutomationJobsDialog open runnerConnected onOpenChange={onOpenChange}
    exactTarget={{ jobId: second.id, requestToken: 'second-results', source: 'job-results' }}
    onReturnFromTargetResults={onReturn} />);
  await waitFor(() => expect(read).toHaveBeenCalledWith(second.id, expect.any(AbortSignal)));
  await screen.findByRole('dialog', { name: AUTOMATION_JOB_TARGET_RESULTS_COPY.title });
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: /^Close$/u }));
  expect(onReturn).not.toHaveBeenCalled();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
  await waitFor(() => {
    const dialog = document.querySelector('[data-automation-jobs-dialog]');
    expect(dialog).not.toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-automation-job="second-job"]'));
  });
});

it('returns focus to Review Results inside its reopened disclosure, then to what opened Activity', async () => {
  const job: AutomationJobRecord = {
    ...recoveredJob(),
    id: 'opened-from-row',
    plan: {
      schemaVersion: 1, kind: 'project-batch-v1', recipeId: 'steps', recipeVersion: '1',
      recipeSnapshot: { id: 'steps', name: 'Steps', description: '', loop: 'product-cleanup', tags: [], steps: [] },
      target: { kind: 'project', projectId: 'project-1', projectName: 'Catalogue' },
      parameters: {}, attachments: [], steps: [],
    },
  };
  useAutomationJobsStore.setState({ jobs: [job], refresh: vi.fn(async () => true) });
  vi.spyOn(automationJobsDatabase, 'readTargetResultsSnapshot').mockResolvedValue({ status: 'available',
    snapshot: { jobId: job.id, updatedAt: job.updatedAt, rows: [] } });
  const opener = document.createElement('button');
  document.body.append(opener);
  opener.focus();
  const view = render(<AutomationJobsDialog onOpenChange={vi.fn()} open runnerConnected />);
  const reviewButton = async () => (await screen.findByText(AUTOMATION_JOB_TARGET_RESULTS_COPY.review)).closest('button') as HTMLButtonElement;
  const first = await reviewButton();
  (first.closest('details') as HTMLDetailsElement).open = true;
  first.focus();
  fireEvent.click(first);
  await screen.findByRole('dialog', { name: AUTOMATION_JOB_TARGET_RESULTS_COPY.title });
  fireEvent.click(screen.getByRole('button', { name: /^Close$/u }));
  await waitFor(() => expect(document.querySelector('[data-automation-jobs-dialog]')).not.toBeNull());
  const second = await reviewButton();
  expect(second).not.toBe(first);
  await waitFor(() => expect(document.activeElement).toBe(second));
  expect((second.closest('details') as HTMLDetailsElement).open).toBe(true);

  view.rerender(<AutomationJobsDialog onOpenChange={vi.fn()} open={false} runnerConnected />);
  await waitFor(() => expect(document.activeElement).toBe(opener));
  opener.remove();
});

it('selects only the matching project targets when requested from Target Results', async () => {
  const batchJob: AutomationJobRecord = {
    ...recoveredJob(),
    id: 'batch-job',
    plan: {
      schemaVersion: 1,
      kind: 'project-batch-v1',
      recipeId: 'batch-recipe',
      recipeVersion: '1',
      recipeSnapshot: { id: 'batch-recipe', name: 'Batch Recipe', description: 'Batch', loop: 'product-cleanup', tags: [], steps: [] },
      target: { kind: 'project', projectId: 'project-1', projectName: 'Catalogue' },
      parameters: {},
      attachments: [
        { kind: 'project-document', id: 'att-0', name: 'Good photo', projectId: 'project-1', documentRefId: 'doc-0' },
        { kind: 'project-document', id: 'att-1', name: 'Skipped photo', projectId: 'project-1', documentRefId: 'doc-1' },
      ],
      steps: [],
    },
    batchSummary: {
      total: 2, completed: 2, processed: 1, skipped: 1, exported: 0,
      nextOrdinal: 2, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe',
    },
  };
  useAutomationJobsStore.setState({ jobs: [batchJob], refresh: vi.fn(async () => true) });
  vi.spyOn(automationJobsDatabase, 'readTargetResultsSnapshot').mockResolvedValue({
    status: 'available',
    snapshot: {
      jobId: batchJob.id,
      updatedAt: batchJob.updatedAt,
      rows: [
        { ordinal: 0, name: 'Good photo', evidence: 'matched', status: 'succeeded', downloadRequestCount: 0, reason: null },
        { ordinal: 1, name: 'Skipped photo', evidence: 'matched', status: 'skipped', downloadRequestCount: 0, reason: 'Needs a check' },
      ],
    },
  });
  const onReturn = vi.fn();
  render(<AutomationJobsDialog open runnerConnected onOpenChange={vi.fn()}
    exactTarget={{ jobId: batchJob.id, requestToken: 'batch-results', source: 'job-results' }}
    onReturnFromTargetResults={onReturn} />);
  await screen.findByRole('dialog', { name: AUTOMATION_JOB_TARGET_RESULTS_COPY.title });
  fireEvent.click(await screen.findByRole('button', { name: 'Select Matching in Project' }));
  expect(onReturn).toHaveBeenCalledExactlyOnceWith(batchJob.id, [1]);
});

describe('AutomationJobsDialog close focus restore', () => {
  it('returns focus to the button that opened Jobs when the dialog closes', async () => {
    const opener = document.createElement('button');
    opener.type = 'button';
    opener.textContent = 'Open Activity';
    document.body.append(opener);
    opener.focus();
    expect(document.activeElement).toBe(opener);

    const view = render(
      <AutomationJobsDialog open onOpenChange={() => undefined} runnerConnected />,
    );
    await screen.findByRole('dialog');

    view.rerender(
      <AutomationJobsDialog open={false} onOpenChange={() => undefined} runnerConnected />,
    );
    await waitFor(() => expect(document.activeElement).toBe(opener));
    opener.remove();
  });

  it('falls back to #project-hub when the opener is no longer mounted', async () => {
    const hub = document.createElement('section');
    hub.id = 'project-hub';
    hub.tabIndex = -1;
    const opener = document.createElement('button');
    opener.type = 'button';
    opener.textContent = 'Transient Jobs trigger';
    hub.append(opener);
    document.body.append(hub);
    opener.focus();

    const view = render(
      <AutomationJobsDialog open onOpenChange={() => undefined} runnerConnected />,
    );
    await screen.findByRole('dialog');

    opener.remove();
    view.rerender(
      <AutomationJobsDialog open={false} onOpenChange={() => undefined} runnerConnected />,
    );
    await waitFor(() => expect(document.activeElement).toBe(hub));
    hub.remove();
  });
});
