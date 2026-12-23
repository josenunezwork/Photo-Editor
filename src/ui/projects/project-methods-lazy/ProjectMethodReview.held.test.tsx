// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: async () => null,
  readProjectMethodMarkSetJson: async () => null,
} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodKeep')>(),
  keepProjectMethodResults: keep,
  reconcileProjectMethodKeep: vi.fn(),
  reconcileProjectMethodUndo: vi.fn(),
}));
vi.mock('./projectMethodKeepHost', () => ({ projectMethodKeepPorts: () => ports, withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run(ports), projectMethodRekeepCardState: ports.rekeepCardState }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
// The record's "Keep N" answer, read at the press; by default every passing photo may join.
const everyOrdinal = async (_project: unknown, _jobId: string, ordinals: readonly number[]) => ordinals;
const joined = vi.hoisted(() => vi.fn(async (_project: unknown, _jobId: string, ordinals: readonly number[]) => ordinals));
// The record's answer the page keeps up to date (`useKeepJoin`); by default it cannot tell, which keeps as before.
const readJoin = vi.hoisted(() => vi.fn(async (): Promise<unknown> => { throw new Error('no record'); }));
vi.mock('@/lib/automation/project/keepJoin/keepJoin', () => ({ keepJoinOrdinals: joined, readKeepJoin: readJoin }));
// The person's rows written to the project record, in order.
const recorded = vi.hoisted(() => [] as { type: string; resultId?: string }[]);
vi.mock('@/lib/automation/project/record/index', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/record/index')>(),
  projectRecord: () => ({ appendEvent: async (event: { type: string; resultId?: string }) => { recorded.push({ type: event.type, resultId: event.resultId }); return { ok: true }; } }),
}));
const { ProjectMethodReview } = await import('./ProjectMethodReview');
// Loaded here, so the page's own on-demand load of it is immediate.
await import('@/lib/automation/project/record/index');

const IDS = ['a', 'b', 'c'];
const HOLD_KEY = 'gimpshop.projectMethodReview.holds.v1:p:1';
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: IDS.map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
const ready = (ordinal: number, extra: object = {}) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: IDS[ordinal],
  status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, methodResult: {}, ...extra });
const card = (id: string) => within(screen.getByRole('heading', { name: `Photo ${id}` }).closest('li')!);

function renderReview() {
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />);
  return within(footer);
}

beforeEach(async () => {
  localStorage.removeItem(HOLD_KEY);
  const versionJson = JSON.stringify(await sampleTestVersion());
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(200);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  items.value = IDS.map((_, ordinal) => ready(ordinal));
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
    plan: { projectMethod: { versionJson, targets: IDS.map(documentRefId => ({ documentRefId })) } } } as unknown as AutomationJobRecord] });
});
afterEach(() => { cleanup(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); keep.mockReset(); joined.mockReset().mockImplementation(everyOrdinal); localStorage.removeItem(HOLD_KEY); useAutomationJobsStore.setState({ jobs: [] }); });

it('does not count a held photo as ready, before or after Keep All Ready', async () => {
  const footer = renderReview();
  const nav = within(await screen.findByRole('navigation', { name: REVIEW_COPY.navigation }));
  // Without holds the published labels are unchanged.
  expect(await screen.findByRole('region', { name: COPY.readySection(3) })).toBeTruthy();
  expect(nav.getByRole('link', { name: 'Ready (3)' })).toBeTruthy();

  fireEvent.click(card('a').getByRole('button', { name: REVIEW_COPY.hold }));
  expect(screen.getByRole('region', { name: `${COPY.readySection(2)} · 1 set aside` })).toBeTruthy();
  expect(nav.getByRole('link', { name: 'Ready (2) · 1 set aside' })).toBeTruthy();
  expect(nav.queryByRole('link', { name: 'Ready (3)' })).toBeNull();

  keep.mockImplementationOnce(async (_jobId: string, ordinals: readonly number[], _ports: unknown, notify: (ordinal: number, outcome: string, done: number) => Promise<void>) => {
    for (const [index, ordinal] of ordinals.entries()) {
      items.value[ordinal] = ready(ordinal, { methodKeep: { state: 'kept', operationId: `keep-${ordinal}` } });
      await notify(ordinal, 'kept', index + 1);
    }
    return ordinals.map(() => 'kept');
  });
  // Keep All Ready still counts and keeps exactly the photos that are not held.
  const keepAll = await footer.findByRole('button', { name: COPY.keepPassing(2) });
  await waitFor(() => expect((keepAll as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(keepAll);
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  expect(keep.mock.calls[0]?.[1]).toEqual([1, 2]);

  // The held photo stays visible in the Ready section, but the tab no longer counts it as ready.
  expect(await nav.findByRole('link', { name: 'Ready (0) · 1 set aside' })).toBeTruthy();
  expect(screen.getByRole('region', { name: `${COPY.readySection(0)} · 1 set aside` })).toBeTruthy();
  expect(screen.queryByRole('region', { name: COPY.readySection(1) })).toBeNull();
  expect(nav.queryByRole('link', { name: 'Ready (1)' })).toBeNull();
  expect(card('a').getByRole('button', { name: REVIEW_COPY.held }).getAttribute('aria-pressed')).toBe('true');
  expect(JSON.parse(localStorage.getItem(HOLD_KEY)!)).toEqual({ v: 1, jobs: { job: [{ ordinal: 0, documentRefId: 'a' }] } });
});

it('records Set Aside and its release as the grid does, which is what Keep N reads, and nothing for a photo that was not held', async () => {
  const rowsOf = (ordinal: number) => recorded.filter(row => row.resultId === `method:job:${ordinal.toString()}`).map(row => row.type);
  renderReview();
  await screen.findByRole('region', { name: COPY.readySection(3) });
  keep.mockImplementationOnce(async (_jobId: string, ordinals: readonly number[], _ports: unknown, notify: (ordinal: number, outcome: string, done: number) => Promise<void>) => {
    await notify(ordinals[0]!, 'kept', 1);
    return ['kept'];
  });
  fireEvent.click(card('c').getByRole('button', { name: COPY.keep }));
  await screen.findByRole('region', { name: COPY.readySection(2) });
  fireEvent.click(card('b').getByRole('button', { name: REVIEW_COPY.hold }));
  await waitFor(() => expect(rowsOf(1)).toEqual(['result-set-aside']));
  fireEvent.click(card('b').getByRole('button', { name: REVIEW_COPY.held }));
  await waitFor(() => expect(rowsOf(1)).toEqual(['result-set-aside', 'result-put-back']));
  expect(rowsOf(2)).toEqual([]);
});

it('Keep Passing names and keeps only the passing photos the record lets join, read again at the press', async () => {
  // The record says photo b was set aside on the page (or waits for a look): it stays out of the bulk keep and its count.
  joined.mockImplementation(async (_project, _jobId, ordinals) => ordinals.filter(ordinal => ordinal !== 1));
  const footer = renderReview();
  await screen.findByRole('region', { name: COPY.readySection(3) });
  keep.mockImplementationOnce(async (_jobId: string, ordinals: readonly number[]) => ordinals.map(() => 'kept'));
  const keepAll = await footer.findByRole('button', { name: COPY.keepPassing(2) });
  expect(footer.queryByRole('button', { name: COPY.keepPassing(3) })).toBeNull();
  await waitFor(() => expect((keepAll as HTMLButtonElement).disabled).toBe(false));
  joined.mockClear();
  fireEvent.click(keepAll);
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  expect(joined).toHaveBeenCalledWith(project, 'job', [0, 1, 2]);
  expect(keep.mock.calls[0]?.[1]).toEqual([0, 2]);
});

it('Keep Passing is refused when the record lets none of the passing photos join', async () => {
  joined.mockImplementation(async () => []);
  const footer = renderReview();
  await screen.findByRole('region', { name: COPY.readySection(3) });
  const keepAll = await footer.findByRole('button', { name: COPY.keepPassing(0) });
  expect((keepAll as HTMLButtonElement).disabled).toBe(true);
});

it('Keep Passing reads its count again when the record answers anew (a set-aside made on the page)', async () => {
  let answer: (value: unknown) => void = () => undefined;
  readJoin.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
  const footer = renderReview();
  await screen.findByRole('region', { name: COPY.readySection(3) });
  expect(await footer.findByRole('button', { name: COPY.keepPassing(3) })).toBeTruthy();
  // Photo b is set aside on the page; the record's next answer makes the button read again and name 2.
  joined.mockImplementation(async (_project, _jobId, ordinals) => ordinals.filter(ordinal => ordinal !== 1));
  await waitFor(() => expect(readJoin).toHaveBeenCalled());
  answer({ status: 'ready', join: new Set([0, 2]), openEach: new Set(), held: new Set([1]) });
  expect(await footer.findByRole('button', { name: COPY.keepPassing(2) })).toBeTruthy();
  readJoin.mockReset().mockImplementation(async () => { throw new Error('no record'); });
});
