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
const { ProjectMethodReview } = await import('./ProjectMethodReview');

const IDS = ['a', 'b', 'c'];
const HOLD_KEY = 'gimpshop.projectMethodReview.holds.v1:p:1';
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: IDS.map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
const ready = (ordinal: number, extra: object = {}) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: IDS[ordinal],
  status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, methodResult: {}, ...extra });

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
afterEach(() => { cleanup(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); keep.mockReset(); localStorage.removeItem(HOLD_KEY); useAutomationJobsStore.setState({ jobs: [] }); });

const tiles = () => Array.from(document.querySelectorAll<HTMLElement>('[data-project-method-storefront-tile]'));

it('shows Ready as a dense After-only storefront grid with one tab stop, and H still holds', async () => {
  renderReview();
  const nav = within(await screen.findByRole('navigation', { name: REVIEW_COPY.navigation }));
  const region = await screen.findByRole('region', { name: COPY.readySection(3) });
  // Ready's Storefront Grid toggle sits at the right of the review header row.
  const toggle = screen.getByRole('button', { name: REVIEW_COPY.storefrontGrid });
  expect(toggle.closest('[data-project-method-review-header]')).toBeTruthy();
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  expect(tiles()).toHaveLength(0);
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  await waitFor(() => expect(tiles()).toHaveLength(3));
  const list = region.querySelector('ul')!;
  expect(list.className).toContain('lg:grid-cols-6');
  // The Before/After pair is gone; each tile keeps Inspect and Hold.
  expect(within(region).queryAllByText(COPY.before)).toHaveLength(0);
  const cards = Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-project-method-result]'));
  expect(cards.filter(card => card.tabIndex === 0)).toHaveLength(1);
  expect(within(cards[0]!).getByRole('button', { name: REVIEW_COPY.hold })).toBeTruthy();
  cards[0]!.focus();
  fireEvent.keyDown(cards[0]!, { key: 'j' });
  expect(document.activeElement).toBe(cards[1]);
  expect(cards.filter(card => card.tabIndex === 0)).toEqual([cards[1]]);
  fireEvent.keyDown(cards[1]!, { key: 'h' });
  expect(await nav.findByRole('link', { name: 'Ready (2) · 1 set aside' })).toBeTruthy();
  // The badge and the pressed Held button now share a word; the badge is the one that is not a button.
  expect(within(cards[1]!).getAllByText(REVIEW_COPY.heldBadge).filter(node => !node.closest('button'))).toHaveLength(1);
  // The choice belongs to the section and switches back.
  fireEvent.click(toggle);
  await waitFor(() => expect(tiles()).toHaveLength(0));
});

it('draws the Look margin over every tile only while Guides is on', async () => {
  renderReview();
  const region = await screen.findByRole('region', { name: COPY.readySection(3) });
  expect(screen.queryByRole('button', { name: REVIEW_COPY.guides })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.storefrontGrid }));
  await waitFor(() => expect(tiles()).toHaveLength(3));
  expect(region.querySelectorAll('[data-method-guides]')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.guides }));
  expect(region.querySelectorAll('[data-method-guides]')).toHaveLength(3);
});

it('uses one name for each thing: the step title matches the button that opens it, and the section says Ready', () => {
  expect(REVIEW_COPY.title).toBe(COPY.reviewTitle);
  expect(REVIEW_COPY.heldBadge).toBe(REVIEW_COPY.held);
  expect(COPY.readySection(4)).toBe(REVIEW_COPY.ready(4));
});
