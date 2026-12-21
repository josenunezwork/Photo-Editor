// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as snapshots from '@/lib/library/projectDocuments';
import { sampleTestVersion, staleSampleTestLook } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { PROJECT_METHOD_PROOF_SHEET_COPY as PROOF_SHEET_COPY } from './projectMethodProofSheetCopy';

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: async () => null,
  readProjectMethodMarkSetJson: async () => null,
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
const { ProjectMethodReview } = await import('./ProjectMethodReview');

const IDS = ['a', 'b', 'c', 'd', 'e'];
const project = (ids: readonly string[]) => ({ id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject);
const row = (ordinal: number, status: 'succeeded' | 'pending') => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: IDS[ordinal],
  status, startedAt: 1, endedAt: status === 'pending' ? null : 2, exportCount: 0, skipReason: null, methodResult: status === 'pending' ? null : {} });
let versionJson = '';
const setJob = (job: object) => useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'interrupted', lease: null, updatedAt: 1, attempts: [],
  plan: { kind: 'project-method-v1', projectMethod: { versionJson, targets: IDS.map(documentRefId => ({ documentRefId })) } }, ...job } as unknown as AutomationJobRecord] });
function renderReview(onRunRest: ((ids: readonly string[]) => void) | undefined, ids: readonly string[] = IDS) {
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} onRunRest={onRunRest} project={project(ids)} />);
}

beforeEach(async () => {
  versionJson = JSON.stringify(await sampleTestVersion());
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(200);
  items.value = [row(0, 'succeeded'), row(1, 'succeeded'), row(2, 'pending'), row(3, 'pending'), row(4, 'pending')];
});
afterEach(() => { cleanup(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); useAutomationJobsStore.setState({ jobs: [] }); });

it('offers Apply to the 3 Left for a stopped run that cannot resume and hands over exactly those photos', async () => {
  setJob({});
  const onRunRest = vi.fn();
  renderReview(onRunRest);
  const button = await screen.findByRole('button', { name: REVIEW_COPY.runRest(3) });
  expect(button.textContent).toBe('Apply to the 3 Left');
  fireEvent.click(button);
  expect(onRunRest).toHaveBeenCalledTimes(1);
  expect(onRunRest).toHaveBeenCalledWith(['c', 'd', 'e']);
});

it('does not repeat the action in the More menu', async () => {
  setJob({});
  renderReview(vi.fn());
  await screen.findByRole('button', { name: REVIEW_COPY.runRest(3) });
  // More now leads with Proof Sheet…; Apply to the N Left is never one of its items.
  expect(screen.getAllByRole('button', { name: REVIEW_COPY.runRest(3) })).toHaveLength(1);
  fireEvent.keyDown(screen.getByRole('button', { name: REVIEW_COPY.moreLabel }), { key: 'Enter' });
  const items = await screen.findAllByRole('menuitem');
  expect(items.map(item => item.textContent)).toEqual([PROOF_SHEET_COPY.launch]);
});

it('leaves out photos removed from the project and hides the action at zero', async () => {
  setJob({});
  const onRunRest = vi.fn();
  renderReview(onRunRest, ['a', 'b', 'c']);
  fireEvent.click(await screen.findByRole('button', { name: REVIEW_COPY.runRest(1) }));
  expect(onRunRest).toHaveBeenCalledWith(['c']);
  cleanup();
  renderReview(onRunRest, ['a', 'b']);
  await screen.findByText(/The run stopped after/);
  expect(screen.queryByRole('button', { name: /Left$/ })).toBeNull();
});

it('shows nothing when Resume is offered, the run finished, or the host gives no handler', async () => {
  setJob({ batchSummary: { resumeSafety: 'safe', activeOrdinal: null, completed: 2 } });
  renderReview(vi.fn());
  await screen.findByText(/The run stopped|stopped/i);
  expect(screen.queryByRole('button', { name: /Left$/ })).toBeNull();
  cleanup();
  setJob({});
  renderReview(undefined);
  await screen.findByText(/The run stopped after/);
  expect(screen.queryByRole('button', { name: /Left$/ })).toBeNull();
  cleanup();
  setJob({ status: 'succeeded' });
  items.value = IDS.map((_, ordinal) => row(ordinal, 'succeeded'));
  renderReview(vi.fn());
  await screen.findByRole('heading', { name: REVIEW_COPY.title });
  expect(screen.queryByRole('button', { name: /Left$/ })).toBeNull();
  expect(within(document.body).queryByText(/The run stopped/)).toBeNull();
});

it('exposes Apply Look Again on failed check groups in Review and withholds it when paused or stale', async () => {
  const failedItem = (ordinal: number) => ({
    jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: IDS[ordinal],
    status: 'skipped', needsCheck: true, startedAt: 1, endedAt: 2, exportCount: 0, skipReason: 'Timed out',
    methodFailureJson: JSON.stringify({ failures: ['execution-time-limit'] }),
  });
  items.value = [row(0, 'succeeded'), failedItem(1), failedItem(2), row(3, 'succeeded'), row(4, 'succeeded')];
  setJob({ status: 'succeeded' });
  const onRetryGroupSameLook = vi.fn();
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} onRetryGroupSameLook={onRetryGroupSameLook} project={project(IDS)} />);
  const retryBtn = await screen.findByRole('button', { name: 'Apply Look Again to 2 Photos…' });
  fireEvent.click(retryBtn);
  expect(onRetryGroupSameLook).toHaveBeenCalledExactlyOnceWith(['b', 'c']);
  cleanup();

  // Paused run withholds same-Look retry.
  setJob({ status: 'paused' });
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} onRetryGroupSameLook={vi.fn()} project={project(IDS)} />);
  await screen.findByRole('heading', { name: REVIEW_COPY.title });
  expect(screen.queryByRole('button', { name: /Apply Look Again/ })).toBeNull();
  cleanup();

  // Stale look (helper digest no longer matches this editor's implementation) withholds same-Look retry.
  const { version: staleVersion } = await staleSampleTestLook(await sampleTestVersion(), {} as never);
  versionJson = JSON.stringify(staleVersion);
  setJob({ status: 'succeeded' });
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} onRetryGroupSameLook={vi.fn()} project={project(IDS)} />);
  await screen.findByRole('heading', { name: REVIEW_COPY.title });
  expect(screen.queryByRole('button', { name: /Apply Look Again/ })).toBeNull();
});
