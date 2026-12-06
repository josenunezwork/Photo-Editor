// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as snapshots from '@/lib/library/projectDocuments';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const keep = vi.hoisted(() => vi.fn());
const ports = vi.hoisted(() => { const single = { estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }; return { ...single, estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) => new Map(await Promise.all(entries.map(async entry => [entry.ordinal, await Promise.resolve(single.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))) }; });
vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: {
    listItems: async () => ({ items: items.value, corruptCount: 0 }),
    readMethodCandidate: async () => null,
    readProjectMethodMarkSetJson: async () => null,
  },
}));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodKeep')>(),
  keepProjectMethodResults: keep,
  undoProjectMethodResult: vi.fn(),
  reconcileProjectMethodKeep: vi.fn(),
  reconcileProjectMethodUndo: vi.fn(),
}));
vi.mock('./projectMethodKeepHost', () => ({
  projectMethodKeepPorts: () => ports,
  withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run(ports),
  projectMethodRekeepCardState: ports.rekeepCardState,
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: { get: () => ({ phase: 'absent' }), subscribe: () => () => undefined },
}));
const { ProjectMethodReview } = await import('./ProjectMethodReview');

const id = (ordinal: number) => `p${ordinal}`;
const UNUSUAL = new Set([1, 4]);
const readyItem = (ordinal: number) => ({
  jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: id(ordinal), status: 'succeeded',
  startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null,
  methodResult: UNUSUAL.has(ordinal) ? { executionJson: JSON.stringify({ derived: { markAction: 'removed' } }) } : {},
});
// The footer's occasional actions live in one More menu; Enter opens it the way a keyboard user would.
const moreItem = (name: string) => {
  act(() => { fireEvent.keyDown(screen.getByRole('button', { name: REVIEW_COPY.moreLabel }), { key: 'Enter' }); });
  return screen.getByRole('menuitem', { name });
};
const card = (ordinal: number) => document.querySelector<HTMLElement>(`[data-project-method-result="${id(ordinal)}"]`)!;
const visibleCardIds = () => [...document.querySelectorAll<HTMLElement>('[data-project-method-result]')].map(element => element.dataset.projectMethodResult);

async function setup(count: number) {
  const versionJson = JSON.stringify(await sampleTestVersion());
  const project = {
    id: 'p', name: 'P', createdAt: 1, updatedAt: 1,
    documents: Array.from({ length: count }, (_, ordinal) => ({
      id: id(ordinal), title: `Photo ${ordinal}`, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: `t-${ordinal}` },
    })),
  } as LibraryProject;
  items.value = Array.from({ length: count }, (_, ordinal) => readyItem(ordinal));
  useAutomationJobsStore.setState({
    jobs: [{
      id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
      plan: { projectMethod: { versionJson, targets: Array.from({ length: count }, (_, ordinal) => ({ documentRefId: id(ordinal) })) } },
    } as unknown as AutomationJobRecord],
  });
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />);
  await screen.findByRole('heading', { name: 'Photo 0' });
  return within(footer);
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(1e9);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  keep.mockReset();
  keep.mockImplementation(async (_jobId: string, ordinals: readonly number[]) => ordinals.map(() => 'kept'));
});
afterEach(() => {
  cleanup();
  document.querySelectorAll('footer').forEach(footer => footer.remove());
  vi.restoreAllMocks();
  useAutomationJobsStore.setState({ jobs: [] });
});

it('shows only unusual Ready photos under Unusual (n) and restores all on Show All', async () => {
  const footer = await setup(6);
  fireEvent.click(moreItem(REVIEW_COPY.showUnusual(2)));
  expect(visibleCardIds()).toEqual(['p1', 'p4']);
  fireEvent.click(footer.getByRole('button', { name: COPY.undoAllShowAll }));
  expect(visibleCardIds()).toHaveLength(6);
});

it('offers no Unusual chip when nothing is unusual', async () => {
  UNUSUAL.clear();
  try {
    const footer = await setup(3);
    expect(footer.queryByRole('button', { name: /^Unusual/ })).toBeNull();
    expect(document.querySelector('[data-project-method-show-unusual]')).toBeNull();
  } finally { UNUSUAL.add(1); UNUSUAL.add(4); }
});

it('Keep All Ready while Unusual is shown still keeps every passing unheld Ready photo', async () => {
  const footer = await setup(6);
  fireEvent.click(within(card(0)).getByRole('button', { name: REVIEW_COPY.hold }));
  const keepAll = await footer.findByRole<HTMLButtonElement>('button', { name: COPY.keepPassing(5) });
  await waitFor(() => expect(keepAll.disabled).toBe(false));
  fireEvent.click(moreItem(REVIEW_COPY.showUnusual(2)));
  expect(visibleCardIds()).toEqual(['p1', 'p4']);
  fireEvent.click(footer.getByRole('button', { name: COPY.keepPassing(5) }));
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  expect(keep.mock.calls[0]?.[1]).toEqual([1, 2, 3, 4, 5]);
});
