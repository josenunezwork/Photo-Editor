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
const candidates = vi.hoisted(() => ({ pixels: new Map<number, { width: number; height: number; rgba: Uint8Array }>(), digests: new Map<number, string>() }));
const readCandidate = vi.hoisted(() => vi.fn());
const viewport = { observers: [] as { callback: IntersectionObserverCallback }[] };
/** Scrolls every card into view. */
const showAll = () => act(() => {
  const entries = Array.from(document.querySelectorAll('[data-project-method-result]')).map(target => ({ target, isIntersecting: true }) as unknown as IntersectionObserverEntry);
  for (const observer of viewport.observers) observer.callback(entries, observer as unknown as IntersectionObserver);
});
const measured = vi.hoisted(() => ({ count: 0 }));
const keep = vi.hoisted(() => vi.fn());
const ports = vi.hoisted(() => { const single = { estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }; return { ...single, estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) => new Map(await Promise.all(entries.map(async entry => [entry.ordinal, await Promise.resolve(single.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))) }; });
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: readCandidate,
  readProjectMethodMarkSetJson: async () => null,
} }));
// Counts every real measure, so the test proves the set measure ran for each row (not a stub).
vi.mock('@/lib/automation/generalImage/catalogueSetSummary', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/catalogueSetSummary')>();
  return { ...actual, measureCatalogueSetRow: (input: Parameters<typeof actual.measureCatalogueSetRow>[0]) => { measured.count++; return actual.measureCatalogueSetRow(input); } };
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

/** A red product on a plain backdrop; `bg` moves the backdrop, `left` the product. */
function result(bg = 255, left = 48): { width: number; height: number; rgba: Uint8Array } {
  const rgba = new Uint8Array(EDGE * EDGE * 4);
  for (let i = 0; i < EDGE * EDGE; i++) rgba.set([bg, bg, bg, 255], i * 4);
  for (let y = 40; y < 112; y++) for (let x = left; x < left + 64; x++) rgba.set([200, 40, 40, 255], (y * EDGE + x) * 4);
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
  measured.count = 0;
  // No card ever scrolls into view, so only the idle pass can read candidates.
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

const tileNames = () => Array.from(document.querySelectorAll<HTMLElement>('[data-project-method-result]'))
  .map(card => `Photo ${card.dataset.projectMethodResult}`);
const status = () => document.querySelector('[data-project-method-difference-status]')?.textContent;

async function turnOn() {
  const region = await screen.findByRole('region', { name: COPY.readySection(6) });
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.storefrontGrid }));
  await waitFor(() => expect(tileNames()).toHaveLength(6));
  expect(screen.getByRole('button', { name: REVIEW_COPY.storefrontGrid }).getAttribute('aria-pressed')).toBe('true');
  const toggle = screen.getByRole('button', { name: REVIEW_COPY.mostDifferentFirst });
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(toggle);
  return region;
}

it('measures every row without scrolling, puts the differing one first with its reason, and keeps J/K on the visible order', async () => {
  const footer = renderReview();
  const keepAll = await footer.findByRole('button', { name: COPY.keepPassing(6) });
  expect(readCandidate).not.toHaveBeenCalled();
  const region = await turnOn();
  // No card was scrolled into view: the idle pass read and measured all six.
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(1, 6)));
  expect(readCandidate.mock.calls.map(call => call[1]).sort()).toEqual([0, 1, 2, 3, 4, 5]);
  expect(measured.count).toBe(6);
  expect(tileNames()).toEqual(['Photo e', 'Photo a', 'Photo b', 'Photo c', 'Photo d', 'Photo f']);
  showAll();
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-storefront-tile]')).toHaveLength(6));
  const lines = Array.from(region.querySelectorAll('[data-project-method-difference]')).map(line => line.textContent);
  expect(lines).toEqual([REVIEW_COPY.differenceReason['backdrop:darker']]);
  // J steps through the cards as shown.
  const cards = Array.from(region.querySelectorAll<HTMLElement>('ul > [data-project-method-result]'));
  expect(cards.map(card => card.dataset.projectMethodResult)).toEqual(['e', 'a', 'b', 'c', 'd', 'f']);
  cards[0]!.focus();
  fireEvent.keyDown(cards[0]!, { key: 'j' });
  expect(document.activeElement).toBe(cards[1]);
  // The inspector pages in that same order, not the order of the run.
  readCandidate.mockResolvedValue(null);
  cards[0]!.focus();
  fireEvent.keyDown(cards[0]!, { key: 'Enter' });
  const inspector = await screen.findByRole('dialog');
  expect(inspector.querySelector('[data-inspector-position]')?.textContent).toBe('1 of 6');
  fireEvent.keyDown(inspector, { key: 'j' });
  fireEvent.keyDown(inspector, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(cards[1]));
  // View state only: Keep All Ready still keeps the same six and nothing was kept.
  expect(keepAll.textContent).toBe(COPY.keepPassing(6));
  expect(keep).not.toHaveBeenCalled();
  // Off again: the original order and no reason lines.
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.mostDifferentFirst }));
  expect(tileNames()).toEqual(IDS.map(id => `Photo ${id}`));
  expect(region.querySelectorAll('[data-project-method-difference]')).toHaveLength(0);
  expect(status()).toBeUndefined();
});

it('says every result matches, and counts results it could not compare', async () => {
  candidates.pixels.set(4, result());
  candidates.pixels.set(5, { ...result(), rgba: result().rgba.map((value, index) => index % 4 === 3 ? 0 : value) });
  renderReview();
  await turnOn();
  await waitFor(() => expect(status()).toBe(`${REVIEW_COPY.differenceNone(5)} · ${REVIEW_COPY.differenceUnreadable(1)}`));
  expect(tileNames()).toEqual(IDS.map(id => `Photo ${id}`));
});

it('measures a result again when its candidate changes', async () => {
  renderReview();
  await turnOn();
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(1, 6)));
  expect(measured.count).toBe(6);
  // A Fix replaced e's candidate with one that matches the rest.
  candidates.pixels.set(4, result());
  candidates.digests.set(4, 'digest-e-fixed');
  items.value = IDS.map((_, ordinal) => ready(ordinal));
  act(() => setJob(2));
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceNone(6)));
  expect(measured.count).toBe(7);
  expect(tileNames()).toEqual(IDS.map(id => `Photo ${id}`));
});

it('offers no ranking for a section under three photos', async () => {
  items.value = [ready(0), ready(1)];
  renderReview();
  await screen.findByRole('region', { name: COPY.readySection(2) });
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.storefrontGrid }));
  const toggle = screen.getByRole('button', { name: REVIEW_COPY.mostDifferentFirst }) as HTMLButtonElement;
  expect(toggle.disabled).toBe(true);
  expect(toggle.title).toBe(REVIEW_COPY.mostDifferentNeedsThree);
});

it('keeps the sticky header to two rows: Storefront Grid on the first, its own controls on a second that exists only while it is pressed', async () => {
  renderReview();
  await screen.findByRole('region', { name: COPY.readySection(6) });
  const header = document.querySelector('[data-project-method-review-header]')!;
  const grid = screen.getByRole('button', { name: REVIEW_COPY.storefrontGrid });
  expect(header.querySelector('[data-project-method-review-header-extras]')).toBeNull();
  expect(screen.queryByRole('button', { name: REVIEW_COPY.mostDifferentFirst })).toBeNull();
  fireEvent.click(grid);
  const extras = header.querySelector('[data-project-method-review-header-extras]')!;
  expect(extras).toBeTruthy();
  expect(extras.contains(grid)).toBe(false);
  expect(extras.contains(screen.getByRole('button', { name: REVIEW_COPY.mostDifferentFirst }))).toBe(true);
});
