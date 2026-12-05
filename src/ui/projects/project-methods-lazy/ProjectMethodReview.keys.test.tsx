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
import { PROJECT_METHOD_REVIEW_KEYS_COPY as KEYS_COPY } from './projectMethodReviewKeysCopy';

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const keep = vi.hoisted(() => vi.fn());
const ports = vi.hoisted(() => ({ estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: async () => null,
} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodKeep')>(),
  keepProjectMethodResults: keep,
  undoProjectMethodResult: vi.fn(),
  reconcileProjectMethodKeep: vi.fn(),
  reconcileProjectMethodUndo: vi.fn(),
}));
vi.mock('./projectMethodKeepHost', () => ({ projectMethodKeepPorts: () => ports, withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run(ports), projectMethodRekeepCardState: ports.rekeepCardState }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
const { ProjectMethodReview } = await import('./ProjectMethodReview');

type State = 'ready' | 'kept' | 'undone' | 'check';
const id = (ordinal: number) => `p${ordinal}`;
const title = (ordinal: number) => `Photo ${ordinal}`;
const row = (ordinal: number, state: State) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: id(ordinal),
  startedAt: 1, endedAt: 2, exportCount: 0,
  ...(state === 'check' ? { status: 'skipped', needsCheck: true, skipReason: 'x', methodFailureJson: JSON.stringify({ failures: ['cropped-at-source-frame'] }) }
    : { status: 'succeeded', skipReason: null, methodResult: {},
      ...(state === 'ready' ? {} : { methodKeep: { state, operationId: `keep-${ordinal}` } }) }) });
let project: LibraryProject;
const holdKey = () => `gimpshop.projectMethodReview.holds.v1:${project.id}:${project.createdAt}`;

async function setup(states: readonly State[]) {
  project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: states.map((_, ordinal) => ({ id: id(ordinal), title: title(ordinal), width: 10, height: 10,
    layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${ordinal}` } })) } as LibraryProject;
  items.value = states.map((state, ordinal) => row(ordinal, state));
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
    plan: { projectMethod: { versionJson: JSON.stringify(await sampleTestVersion()), targets: states.map((_, ordinal) => ({ documentRefId: id(ordinal) })) } } } as unknown as AutomationJobRecord] });
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />);
  await screen.findByRole('heading', { name: title(0) });
  return within(footer);
}
const card = (ordinal: number) => document.querySelector<HTMLElement>(`[data-project-method-result="${id(ordinal)}"]`)!;
const keepButton = async (ordinal: number) => {
  const button = await within(card(ordinal)).findByRole('button', { name: COPY.keep });
  await waitFor(() => expect(button).toHaveProperty('disabled', false));
  return button;
};
const keepSucceeds = () => keep.mockImplementation(async (_jobId: string, ordinals: readonly number[], _ports: unknown, onResult: (ordinal: number, outcome: string) => Promise<void>) => {
  for (const ordinal of ordinals) {
    items.value[ordinal] = row(ordinal, 'kept');
    await onResult(ordinal, 'kept');
  }
  return ordinals.map(() => 'kept');
});

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(1e9);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
});
afterEach(() => { cleanup(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); keep.mockReset(); useAutomationJobsStore.setState({ jobs: [] }); });

it('moves focus to the next Ready card after a single Keep, so J keeps working', async () => {
  keepSucceeds();
  await setup(['ready', 'ready', 'ready']);
  const button = await keepButton(0);
  button.focus();
  fireEvent.click(button);
  await waitFor(() => expect(card(0).dataset.projectMethodResultState).toBe('kept'));
  await waitFor(() => expect(document.activeElement).toBe(card(1)));
  fireEvent.keyDown(card(1), { key: 'j' });
  expect(document.activeElement).toBe(card(2));
});

it('moves focus to the previous Ready card when the kept card was last', async () => {
  keepSucceeds();
  await setup(['ready', 'ready', 'ready']);
  const button = await keepButton(2);
  button.focus();
  fireEvent.click(button);
  await waitFor(() => expect(document.activeElement).toBe(card(1)));
});

it('focuses the message on the same card when a single Keep fails and the card stays Ready', async () => {
  keep.mockImplementation(async () => ['unavailable']);
  await setup(['ready', 'ready']);
  const button = await keepButton(0);
  button.focus();
  fireEvent.click(button);
  const message = await within(card(0)).findByText(COPY.keepOutcome.unavailable);
  await waitFor(() => expect(document.activeElement).toBe(message));
  expect(card(0).dataset.projectMethodResultState).toBe('changed');
});

it('leaves focus on the status after Keep All Ready', async () => {
  keepSucceeds();
  const footer = await setup(['ready', 'ready', 'ready']);
  const bulk = await footer.findByRole('button', { name: COPY.keepPassing(3) });
  await waitFor(() => expect(bulk).toHaveProperty('disabled', false));
  bulk.focus();
  fireEvent.click(bulk);
  const status = await footer.findByText(COPY.keptCount(3, 3));
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(footer.queryByRole('button', { name: COPY.keepPassing(3) })).toBeNull());
  expect(document.activeElement).toBe(status);
});

it('toggles Hold on the focused Ready card with H and saves it', async () => {
  await setup(['ready', 'ready']);
  await keepButton(1);
  card(1).focus();
  expect(fireEvent.keyDown(card(1), { key: 'h' })).toBe(false);
  expect(within(card(1)).getByRole('button', { name: REVIEW_COPY.held }).getAttribute('aria-pressed')).toBe('true');
  expect(within(card(0)).getByRole('button', { name: REVIEW_COPY.hold }).getAttribute('aria-pressed')).toBe('false');
  expect(JSON.parse(localStorage.getItem(holdKey())!)).toEqual({ v: 1, jobs: { job: [{ ordinal: 1, documentRefId: id(1) }] } });
  expect(document.activeElement).toBe(card(1));
  // The shortcut also works from a control inside the card.
  fireEvent.keyDown(within(card(1)).getByRole('button', { name: REVIEW_COPY.held }), { key: 'H' });
  expect(within(card(1)).getByRole('button', { name: REVIEW_COPY.hold }).getAttribute('aria-pressed')).toBe('false');
  expect(keep).not.toHaveBeenCalled();
});

it('ignores H with a modifier, in a text field, and outside a Ready card', async () => {
  await setup(['ready', 'kept', 'check']);
  await keepButton(0);
  const unheld = () => expect(within(card(0)).getByRole('button', { name: REVIEW_COPY.hold }).getAttribute('aria-pressed')).toBe('false');
  card(0).focus();
  for (const modifier of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
    expect(fireEvent.keyDown(card(0), { key: 'h', ...modifier })).toBe(true);
  }
  const input = document.createElement('input');
  card(0).append(input);
  expect(fireEvent.keyDown(input, { key: 'h' })).toBe(true);
  for (const outside of [card(1), card(2), screen.getByRole('heading', { name: COPY.readySection(1) })]) fireEvent.keyDown(outside, { key: 'h' });
  unheld();
  expect(localStorage.getItem(holdKey())).toBeNull();
});

it('states the Ready shortcuts beside the section', async () => {
  await setup(['ready', 'ready']);
  const ready = screen.getByRole('region', { name: COPY.readySection(2) });
  const hint = within(ready).getByText(KEYS_COPY.readyKeys);
  expect(ready.getAttribute('aria-describedby')).toBe(hint.id);
});
