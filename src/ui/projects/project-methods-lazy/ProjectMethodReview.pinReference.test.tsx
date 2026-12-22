// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as snapshots from '@/lib/library/projectDocuments';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { compareWithReference, measureResult, rankResults, rankResultsAgainst } from './projectMethodResultDifference';

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const candidates = vi.hoisted(() => ({ pixels: new Map<number, { width: number; height: number; rgba: Uint8Array }>(), digests: new Map<number, string>() }));
const readCandidate = vi.hoisted(() => vi.fn());
const viewport = { observers: [] as { callback: IntersectionObserverCallback }[] };
const showAll = () => act(() => {
  const entries = Array.from(document.querySelectorAll('[data-project-method-result]')).map(target => ({ target, isIntersecting: true }) as unknown as IntersectionObserverEntry);
  for (const observer of viewport.observers) observer.callback(entries, observer as unknown as IntersectionObserver);
});
const keep = vi.hoisted(() => vi.fn());
const ports = vi.hoisted(() => { const single = { estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }; return { ...single, estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) => new Map(await Promise.all(entries.map(async entry => [entry.ordinal, await Promise.resolve(single.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))) }; });
// Counts the reference comparisons, so the ranking test proves the pinned path ran (not the set median).
const compared = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: readCandidate,
  readProjectMethodMarkSetJson: async () => null,
} }));
vi.mock('./projectMethodResultDifference', async importOriginal => {
  const actual = await importOriginal<typeof import('./projectMethodResultDifference')>();
  return { ...actual, rankResultsAgainst: (...args: Parameters<typeof actual.rankResultsAgainst>) => { compared.count++; return actual.rankResultsAgainst(...args); } };
});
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
const { ProjectMethodReview } = await import('./ProjectMethodReview');

const IDS = ['a', 'b', 'c', 'd', 'e', 'f'];
const EDGE = 160;
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: IDS.map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
const ready = (ordinal: number) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: IDS[ordinal],
  status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, methodResult: { payloadDigest: candidates.digests.get(ordinal) } });

/** A red product on a plain backdrop; `bg` moves the backdrop, `top` the product. */
function result(bg = 255, top = 40): { width: number; height: number; rgba: Uint8Array } {
  const rgba = new Uint8Array(EDGE * EDGE * 4);
  for (let i = 0; i < EDGE * EDGE; i++) rgba.set([bg, bg, bg, 255], i * 4);
  for (let y = top; y < top + 72; y++) for (let x = 48; x < 112; x++) rgba.set([200, 40, 40, 255], (y * EDGE + x) * 4);
  return { width: EDGE, height: EDGE, rgba };
}

function renderReview() {
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />);
  return within(footer);
}
let versionJson = '';
const setJob = (updatedAt: number) => useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt,
  plan: { projectMethod: { versionJson, targets: IDS.map(documentRefId => ({ documentRefId })) } } } as unknown as AutomationJobRecord] });

beforeEach(async () => {
  compared.count = 0;
  viewport.observers = [];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(readonly callback: IntersectionObserverCallback) { viewport.observers.push(this); }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  versionJson = JSON.stringify(await sampleTestVersion());
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(10_000);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  candidates.pixels = new Map(IDS.map((_, ordinal) => [ordinal, ordinal === 4 ? result(205) : result()]));
  candidates.digests = new Map(IDS.map((id, ordinal) => [ordinal, `digest-${id}`]));
  readCandidate.mockReset().mockImplementation(async (_job: string, ordinal: number) => ({
    payloadDigest: candidates.digests.get(ordinal), candidate: { preview: candidates.pixels.get(ordinal) }, receipt: {},
  }));
  items.value = IDS.map((_, ordinal) => ready(ordinal));
  setJob(1);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); keep.mockReset(); useAutomationJobsStore.setState({ jobs: [] }); });

const tileNames = () => Array.from(document.querySelectorAll<HTMLElement>('ul > [data-project-method-result]'))
  .map(card => `Photo ${card.dataset.projectMethodResult}`);
const badges = () => Array.from(document.querySelectorAll<HTMLElement>('[data-project-method-reference-badge]'))
  .map(badge => badge.closest<HTMLElement>('[data-project-method-result]')!.dataset.projectMethodResult);
const lines = () => Array.from(document.querySelectorAll('[data-project-method-difference]')).map(line => line.textContent);
const status = () => document.querySelector('[data-project-method-difference-status]')?.textContent;
const tile = (id: string) => document.querySelector<HTMLElement>(`[data-project-method-result="${id}"]`)!;
const pinButton = (id: string) => within(tile(id)).getByRole('button', { name: /Reference$/ });

async function storefront() {
  await screen.findByRole('region', { name: COPY.readySection(6) });
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.storefrontGrid }));
  await waitFor(() => expect(tileNames()).toHaveLength(6));
  showAll();
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-storefront-tile]')).toHaveLength(6));
}

it('pins one tile as Reference, moves the pin, and puts the pinned tile in the first cell', async () => {
  renderReview();
  await storefront();
  expect(badges()).toEqual([]);
  fireEvent.click(pinButton('c'));
  await waitFor(() => expect(tileNames()[0]).toBe('Photo c'));
  expect(tileNames()).toEqual(['Photo c', 'Photo a', 'Photo b', 'Photo d', 'Photo e', 'Photo f']);
  expect(badges()).toEqual(['c']);
  expect(pinButton('c').getAttribute('aria-label')).toBe(REVIEW_COPY.unpinReference);
  expect(pinButton('c').getAttribute('aria-pressed')).toBe('true');
  // A second pin moves it: still one Reference.
  fireEvent.click(pinButton('d'));
  await waitFor(() => expect(tileNames()[0]).toBe('Photo d'));
  expect(tileNames()).toEqual(['Photo d', 'Photo a', 'Photo b', 'Photo c', 'Photo e', 'Photo f']);
  expect(badges()).toEqual(['d']);
  // The pinned tile is a grid cell in the list, not an overlay.
  expect(tile('d').parentElement!.tagName).toBe('UL');
  expect(getComputedStyle(tile('d')).position).not.toBe('sticky');
  fireEvent.click(pinButton('d'));
  await waitFor(() => expect(badges()).toEqual([]));
  expect(tileNames()).toEqual(IDS.map(id => `Photo ${id}`));
  // View state only.
  expect(keep).not.toHaveBeenCalled();
});

it('ranks against the pinned result, and unpinning restores Most Different First exactly', async () => {
  renderReview();
  await storefront();
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.mostDifferentFirst }));
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(1, 6)));
  const setOrder = tileNames();
  const setLines = lines();
  expect(setOrder).toEqual(['Photo e', 'Photo a', 'Photo b', 'Photo c', 'Photo d', 'Photo f']);
  expect(setLines).toEqual([REVIEW_COPY.differenceReason['backdrop:darker']]);
  expect(compared.count).toBe(0);
  // Pin the darker one: now the other five differ from it.
  fireEvent.click(pinButton('e'));
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(5, 6)));
  expect(compared.count).toBeGreaterThan(0);
  showAll();
  expect(tileNames()).toEqual(['Photo e', 'Photo a', 'Photo b', 'Photo c', 'Photo d', 'Photo f']);
  await waitFor(() => expect(lines()).toEqual(Array(5).fill(REVIEW_COPY.referenceDifferenceReason['backdrop:lighter'])));
  // Pin an ordinary one: only e differs, and the pinned tile leads.
  fireEvent.click(pinButton('b'));
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(1, 6)));
  expect(tileNames()).toEqual(['Photo b', 'Photo e', 'Photo a', 'Photo c', 'Photo d', 'Photo f']);
  expect(lines()).toEqual([REVIEW_COPY.referenceDifferenceReason['backdrop:darker']]);
  fireEvent.click(pinButton('b'));
  await waitFor(() => expect(tileNames()).toEqual(setOrder));
  expect(lines()).toEqual(setLines);
});

it('clears the pin with one status line when the pinned result changes', async () => {
  renderReview();
  await storefront();
  fireEvent.click(pinButton('a'));
  await waitFor(() => expect(badges()).toEqual(['a']));
  // A Fix replaced a's candidate.
  candidates.digests.set(0, 'digest-a-fixed');
  items.value = IDS.map((_, ordinal) => ready(ordinal));
  act(() => setJob(2));
  await waitFor(() => expect(screen.getByText(REVIEW_COPY.referenceCleared).getAttribute('role')).toBe('status'));
  expect(badges()).toEqual([]);
  expect(document.querySelectorAll('[data-project-method-reference-cleared]')).toHaveLength(1);
  showAll();
  await waitFor(() => expect(tileNames()).toEqual(IDS.map(id => `Photo ${id}`)));
  // Pinning again puts the line away.
  fireEvent.click(pinButton('c'));
  await waitFor(() => expect(badges()).toEqual(['c']));
  expect(screen.queryByText(REVIEW_COPY.referenceCleared)).toBeNull();
});

it('pins and unpins from the keyboard alone', async () => {
  const user = userEvent.setup();
  renderReview();
  await storefront();
  pinButton('f').focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(badges()).toEqual(['f']));
  expect(tileNames()[0]).toBe('Photo f');
  pinButton('f').focus();
  await user.keyboard(' ');
  await waitFor(() => expect(badges()).toEqual([]));
});

describe('ranking against a reference', () => {
  const metrics = (pixels: ReturnType<typeof result>, id: string) => measureResult(id, pixels)!;
  it('measures against the pinned row, never flags it, and falls back without it', () => {
    const rows = IDS.map((id, ordinal) => ({ key: ordinal, metrics: metrics(ordinal === 4 ? result(205) : ordinal === 2 ? result(255, 70) : result(), id) }));
    const set = rankResults(rows);
    const against = rankResultsAgainst(rows, 0);
    expect(against.reference).toBe(true);
    expect(against.results.has(0)).toBe(false);
    expect([...against.results.keys()].sort()).toEqual([2, 4]);
    expect(against.results.get(2)!.reason).toMatchObject({ direction: 'lower' });
    // Pinned on the dark one: every light one differs from it.
    expect(rankResultsAgainst(rows, 4).flagged).toBe(5);
    // No reference metrics: the set ranking, unchanged.
    const fallback = rankResultsAgainst(rows.map(row => row.key === 1 ? { ...row, metrics: null } : row), 1);
    expect(fallback.reference).toBe(false);
    expect(fallback.order).toEqual(rankResults(rows.map(row => row.key === 1 ? { ...row, metrics: null } : row)).order);
    expect(set.order[0]).not.toBe(undefined);
  });
  it('finds nothing between equal results', () => {
    expect(compareWithReference(metrics(result(), 'a'), metrics(result(), 'b'))).toBeNull();
  });
});
