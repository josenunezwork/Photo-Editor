// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
const ports = vi.hoisted(() => { const single = { estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }; return { ...single, estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) => new Map(await Promise.all(entries.map(async entry => [entry.ordinal, await Promise.resolve(single.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))) }; });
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
  // Only keys Review binds, in words: no arrows (unbound) and no "J/K", which some fonts draw as an arrow.
  expect(KEYS_COPY.readyKeys).toBe('J and K move · Enter opens · H sets aside · X fixes');
});
it('keeps one card of a section in the Tab order however many cards there are', async () => {
  const states: State[] = [...Array.from({ length: 30 }, () => 'ready' as const), 'kept', 'kept', 'undone', 'undone', 'check', 'check'];
  await setup(states);
  await keepButton(29);
  const tabbableCards = () => [...document.querySelectorAll<HTMLElement>('[data-project-method-result]')]
    .filter(element => element.tabIndex === 0 || element.querySelector('button:not([tabindex="-1"]), summary:not([tabindex="-1"])'))
    .map(element => element.dataset.projectMethodResult);
  // One per section: Ready, Need a check, Kept, Undone.
  expect(tabbableCards()).toEqual([id(0), id(34), id(30), id(32)]);
  card(19).focus();
  await waitFor(() => expect(tabbableCards()).toEqual([id(19), id(34), id(30), id(32)]));
  expect(card(19).tabIndex).toBe(0);
  expect(card(0).tabIndex).toBe(-1);
});

it('reaches Keep All Ready from the twentieth card within ten Tabs', async () => {
  const footer = await setup(Array.from({ length: 30 }, () => 'ready' as const));
  const bulk = await footer.findByRole('button', { name: COPY.keepPassing(30) });
  await waitFor(() => expect(bulk).toHaveProperty('disabled', false));
  await keepButton(19);
  const user = userEvent.setup();
  card(19).focus();
  let presses = 0;
  while (document.activeElement !== bulk && presses < 40) { await user.tab(); presses += 1; }
  expect(document.activeElement).toBe(bulk);
  expect(presses).toBeLessThanOrEqual(10);
});

it('moves with J, K, Home and End, and the next Tab lands inside the card reached', async () => {
  await setup(['ready', 'ready', 'ready', 'ready', 'kept', 'kept', 'kept']);
  await keepButton(3);
  card(1).focus();
  fireEvent.keyDown(card(1), { key: 'End' });
  expect(document.activeElement).toBe(card(3));
  fireEvent.keyDown(card(3), { key: 'Home' });
  expect(document.activeElement).toBe(card(0));
  fireEvent.keyDown(card(0), { key: 'j' });
  expect(document.activeElement).toBe(card(1));
  await userEvent.setup().tab();
  expect(card(1).contains(document.activeElement)).toBe(true);
  expect(document.activeElement).not.toBe(card(1));
  // Kept cards can be walked the same way, since only one of them is a tab stop.
  card(4).focus();
  fireEvent.keyDown(card(4), { key: 'j' });
  expect(document.activeElement).toBe(card(5));
  fireEvent.keyDown(card(5), { key: 'End' });
  expect(document.activeElement).toBe(card(6));
  fireEvent.keyDown(card(6), { key: 'k' });
  expect(document.activeElement).toBe(card(5));
});

it('hands the tab stop to the successor when the active card is kept', async () => {
  keepSucceeds();
  await setup(['ready', 'ready', 'ready']);
  const button = await keepButton(1);
  button.focus();
  fireEvent.click(button);
  await waitFor(() => expect(document.activeElement).toBe(card(2)));
  expect(card(2).tabIndex).toBe(0);
  expect(card(0).tabIndex).toBe(-1);
});

it('moves across Need a check cards with Home and End and keeps one of them as the tab stop', async () => {
  await setup(['check', 'check', 'check', 'ready']);
  const checks = [0, 1, 2].map(card);
  expect(checks.map(element => element.tabIndex)).toEqual([0, -1, -1]);
  checks[1]!.focus();
  expect(fireEvent.keyDown(checks[1]!, { key: 'End' })).toBe(false);
  expect(document.activeElement).toBe(checks[2]);
  await waitFor(() => expect(checks.map(element => element.tabIndex)).toEqual([-1, -1, 0]));
  expect(checks[0]!.querySelector('button:not([tabindex="-1"])')).toBeNull();
  fireEvent.keyDown(checks[2]!, { key: 'Home' });
  expect(document.activeElement).toBe(checks[0]);
  // Outside a card, Home still scrolls the dialog.
  expect(fireEvent.keyDown(screen.getByRole('heading', { name: COPY.checksSection(3) }), { key: 'Home' })).toBe(true);
});

it('opens Review shortcuts on ? when wrapped inside an enclosing dialog, while blocking nested dialogs and text fields', async () => {
  project = {
    id: 'p', name: 'P', createdAt: 1, updatedAt: 1,
    documents: [{ id: id(0), title: title(0), width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 't-0' } }],
  } as LibraryProject;
  items.value = [row(0, 'ready')];
  useAutomationJobsStore.setState({
    jobs: [{
      id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
      plan: { projectMethod: { versionJson: JSON.stringify(await sampleTestVersion()), targets: [{ documentRefId: id(0) }] } },
    } as unknown as AutomationJobRecord],
  });
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(
    <div role="dialog" aria-label="Enclosing Looks dialog">
      <ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />
    </div>,
  );
  await screen.findByRole('heading', { name: title(0) });
  await keepButton(0);

  // Nested dialog inside Review stays blocked.
  const nestedDialog = document.createElement('div');
  nestedDialog.setAttribute('role', 'dialog');
  const nestedButton = document.createElement('button');
  nestedDialog.append(nestedButton);
  card(0).append(nestedDialog);
  expect(fireEvent.keyDown(nestedButton, { key: '?', shiftKey: true })).toBe(true);
  expect(document.querySelector('[data-project-method-review-shortcuts-sheet="true"]')).toBeNull();
  nestedDialog.remove();

  // Text input inside Review stays blocked.
  const input = document.createElement('input');
  card(0).append(input);
  expect(fireEvent.keyDown(input, { key: '?', shiftKey: true })).toBe(true);
  expect(document.querySelector('[data-project-method-review-shortcuts-sheet="true"]')).toBeNull();
  input.remove();

  // Regular focused card inside the enclosing ProjectMethodsDialog opens Review shortcuts.
  card(0).focus();
  expect(fireEvent.keyDown(card(0), { key: '?', shiftKey: true })).toBe(false);
  expect(await waitFor(() => {
    const sheet = document.querySelector('[data-project-method-review-shortcuts-sheet="true"]');
    expect(sheet).not.toBeNull();
    return sheet;
  })).toBeTruthy();
});

it('enters a section from its heading with J, where the strip leaves focus', async () => {
  await setup(['ready', 'ready', 'check']);
  await keepButton(1);
  const heading = document.getElementById('method-review-prepared')!;
  heading.focus();
  fireEvent.keyDown(heading, { key: 'j', metaKey: true });
  expect(document.activeElement).toBe(heading);
  fireEvent.keyDown(heading, { key: 'j' });
  expect(document.activeElement).toBe(card(0));
  const checks = document.getElementById('method-review-checks')!;
  checks.focus();
  fireEvent.keyDown(checks, { key: 'j' });
  expect(document.activeElement).toBe(card(2));
});
