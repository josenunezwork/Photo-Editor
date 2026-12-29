// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { BUTTON, PRIMARY } from './projectMethodsStyles';
import { BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { CONFIRM_ACTION_BUTTON_CLASS, CONFIRM_CANCEL_BUTTON_CLASS } from '@/ui/primitives/ConfirmDialog';

const requestJobControl = vi.hoisted(() => vi.fn());
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const keep = vi.hoisted(() => vi.fn());
const undo = vi.hoisted(() => vi.fn());
const readItems = vi.hoisted(() => vi.fn(async () => ({ items: items.value, corruptCount: 0 })));
const ports = vi.hoisted(() => { const single = { estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }; return { ...single, estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) => new Map(await Promise.all(entries.map(async entry => [entry.ordinal, await Promise.resolve(single.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))) }; });
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: readItems,
  readMethodCandidate: async () => ({ candidate: {}, receipt: {} }),
} }));
// Exercise the real bulk loop and its settlement boundary with controllable per-photo work.
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodKeep')>(),
  keepProjectMethodResults: keep,
  undoProjectMethodResult: undo,
  createProjectMethodUndo: (id: string, given: unknown) => (ordinal: number) => undo(id, ordinal, given),
  reconcileProjectMethodKeep: vi.fn(),
  reconcileProjectMethodUndo: vi.fn(),
}));
vi.mock('./projectMethodKeepHost', () => ({ projectMethodKeepPorts: () => ports, withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run(ports), projectMethodRekeepCardState: ports.rekeepCardState }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
const { LookResultsReview } = await import('./LookResultsReview');

const IDS = ['a', 'b', 'c', 'd', 'e'];
const KEPT = IDS.slice(0, 4);
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: IDS.map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
const row = (ordinal: number, state: 'kept' | 'undone') => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: IDS[ordinal],
  status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, methodResult: {},
  methodKeep: state === 'kept' ? { state, operationId: `keep-${ordinal}` } : { state, operationId: `keep-${ordinal}` } });
const putBack = (ordinal: number) => { items.value[ordinal] = row(ordinal, 'undone'); return 'undone'; };

function renderReview(onExportKept?: () => void) {
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<LookResultsReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} onExportKept={onExportKept} project={project} />);
  return within(footer);
}
const card = (title: string) => within(screen.getByRole('heading', { name: title }).closest('li')!);

async function openUndoAll(footer: ReturnType<typeof renderReview>, count: number) {
  const user = userEvent.setup();
  // Undo Every Keep is an occasional action, so it lives in the footer's More menu.
  await user.click(await footer.findByRole('button', { name: REVIEW_COPY.moreLabel }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.undoAllKept(count) }));
  const dialog = await screen.findByRole('alertdialog', { name: COPY.undoAllTitle });
  return { user, dialog: within(dialog) };
}

beforeEach(async () => {
  const versionJson = JSON.stringify(await sampleTestVersion());
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  items.value = [...KEPT.map((_, ordinal) => row(ordinal, 'kept')), { jobId: 'job', ordinal: 4, attachmentId: 'm:4', documentRefId: 'e', status: 'skipped',
    startedAt: 1, endedAt: 2, exportCount: 0, needsCheck: true, skipReason: 'x', methodFailureJson: JSON.stringify({ failures: ['cropped-at-source-frame'] }) }];
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
    plan: { projectMethod: { versionJson, targets: IDS.map(documentRefId => ({ documentRefId })) } } } as unknown as AutomationJobRecord] });
});
afterEach(() => { cleanup(); document.querySelector('footer')?.remove(); vi.restoreAllMocks(); keep.mockReset(); undo.mockReset(); useAutomationJobsStore.setState({ jobs: [] }); });

it('asks once in plain words, then puts back every kept photo in order, each through its own Undo', async () => {
  undo.mockImplementation(async (_jobId: string, ordinal: number) => putBack(ordinal));
  const footer = renderReview();
  const { user, dialog } = await openUndoAll(footer, 4);
  expect(dialog.getByText(COPY.undoAllBody(4))).toBeTruthy();
  // The confirmation footer every other dialog uses: 32 px ghost Cancel, then the filled action (not danger: it can be kept again).
  expect(dialog.getByRole('button', { name: COPY.cancel }).className).toBe(CONFIRM_CANCEL_BUTTON_CLASS);
  expect(dialog.getByRole('button', { name: COPY.undoAllConfirm }).className).toBe(CONFIRM_ACTION_BUTTON_CLASS);
  await user.click(dialog.getByRole('button', { name: COPY.cancel }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(footer.getByRole('button', { name: REVIEW_COPY.moreLabel })));
  expect(undo).not.toHaveBeenCalled();

  const again = await openUndoAll(footer, 4);
  await again.user.click(again.dialog.getByRole('button', { name: COPY.undoAllConfirm }));
  const summary = await screen.findByText(COPY.undoAllSummary(4, 0));
  await waitFor(() => expect(document.activeElement).toBe(summary));
  expect(undo.mock.calls.map(([jobId, ordinal, given]) => [jobId, ordinal, given])).toEqual(
    KEPT.map((_, ordinal) => ['job', ordinal, { ...ports, onStorageRefusal: expect.any(Function) }]),
  );
  for (const id of KEPT) expect(card(`Photo ${id}`).getByText(COPY.undone)).toBeTruthy();
  expect(footer.getByText(COPY.keptCount(0, 4))).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.undoAllShowThose })).toBeNull();
  expect(footer.queryByRole('button', { name: /^Undo Every Keep/ })).toBeNull();
  // Ready and repeat Keep have separate selections. All individually affordable drafts are included.
  expect(footer.queryByRole('button', { name: COPY.keepPassing(0) })).toBeNull();
  expect((await footer.findByRole('button', { name: COPY.keepAgain(4) })).className).toBe(PRIMARY);
  expect(await card('Photo a').findByRole('button', { name: COPY.keep })).toBeTruthy();
  expect(keep).not.toHaveBeenCalled();
});

it('keeps Export Kept as the forward action after one Undo, with Keep Again beside it', async () => {
  undo.mockImplementation(async (_jobId: string, ordinal: number) => putBack(ordinal));
  const footer = renderReview(vi.fn());
  await screen.findByRole('heading', { name: 'Photo a' });
  await userEvent.setup().click(await card('Photo a').findByRole('button', { name: COPY.undo }));
  expect((await footer.findByRole('button', { name: COPY.keepAgain(1) })).className).toBe(BUTTON);
  expect(footer.getByRole('button', { name: COPY.exportKept }).className).toBe(PRIMARY);
});

it('keeps the undone drafts again together only after a separate click', async () => {
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(200);
  undo.mockImplementation(async (_jobId: string, ordinal: number) => putBack(ordinal));
  keep.mockImplementation(async (_jobId, ordinals, _ports, onResult) => {
    for (const ordinal of ordinals) {
      items.value[ordinal] = row(ordinal, 'kept');
      await onResult(ordinal, 'kept');
    }
    return ordinals.map(() => 'kept');
  });
  const footer = renderReview();
  const { user, dialog } = await openUndoAll(footer, 4);
  await user.click(dialog.getByRole('button', { name: COPY.undoAllConfirm }));
  await screen.findByText(COPY.undoAllSummary(4, 0));
  expect(keep).not.toHaveBeenCalled();

  await user.click(await footer.findByRole('button', { name: COPY.keepAgain(4) }));
  expect(await footer.findByText(COPY.keptCount(4, 4))).toBeTruthy();
  expect(keep).toHaveBeenCalledExactlyOnceWith('job', [0, 1, 2, 3], expect.anything(), expect.any(Function),
    { undoneOperations: new Map(KEPT.map((_, ordinal) => [ordinal, `keep-${ordinal}`])) }, expect.any(AbortSignal), expect.any(Function));
});

it('shows Undo progress before settlement and moves rows to Undone after the batch without rereading the ledger mid-run', async () => {
  let finish!: () => void;
  undo.mockImplementation(async (_jobId: string, ordinal: number) => {
    if (ordinal === 1) await new Promise<void>(resolve => { finish = resolve; });
    return putBack(ordinal);
  });
  const footer = renderReview();
  const { user, dialog } = await openUndoAll(footer, 4);
  const reads = readItems.mock.calls.length;
  await user.click(dialog.getByRole('button', { name: COPY.undoAllConfirm }));
  try {
    await waitFor(() => expect(undo).toHaveBeenCalledTimes(2));
    expect(footer.getByText(COPY.undoAllProgress(1, 4))).toBeTruthy();
    expect(document.querySelector('[data-project-method-result="a"]')?.getAttribute('data-project-method-result-state')).toBe('kept');
    expect(footer.getByText(COPY.keptCount(4, 4))).toBeTruthy();
    expect(readItems).toHaveBeenCalledTimes(reads);
  } finally {
    await act(async () => { finish(); });
  }
  await screen.findByText(COPY.undoAllSummary(4, 0));
  expect(footer.getByText(COPY.keptCount(0, 4))).toBeTruthy();
  expect(card('Photo a').getByText(COPY.undone)).toBeTruthy();
  expect(readItems).toHaveBeenCalledTimes(reads + 1);
});

it('shows each refused photo’s own reason, counts what is still kept, and Show Those filters to them', async () => {
  undo.mockImplementation(async (_jobId: string, ordinal: number) => ordinal === 1 ? 'edited' : ordinal === 2 ? 'open-in-other-tab' : ordinal === 3 ? 'editor-busy' : putBack(ordinal));
  const footer = renderReview();
  const { user, dialog } = await openUndoAll(footer, 4);
  await user.click(dialog.getByRole('button', { name: COPY.undoAllConfirm }));
  const summary = await screen.findByText(COPY.undoAllSummary(1, 3));
  expect(summary.textContent).toBe('1 put back · 3 still kept');
  expect(undo).toHaveBeenCalledTimes(4);
  expect(card('Photo b').getByText(COPY.undoOutcome.edited)).toBeTruthy();
  expect(card('Photo c').getByText(COPY.undoOutcome['open-in-other-tab'])).toBeTruthy();
  // Another tab holding this result, or an unfinished edit here: the card says both, since neither can be ruled out.
  expect(card('Photo d').getByText(COPY.undoOutcome['editor-busy'])).toBeTruthy();
  expect(card('Photo b').getByRole('button', { name: COPY.undo })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: COPY.undoAllShowThose }));
  expect(screen.queryByRole('heading', { name: 'Photo a' })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Photo b' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Photo c' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Photo d' })).toBeTruthy();
  // Show Those shows only those: the photos that need a check wait behind Show All.
  expect(screen.queryByRole('region', { name: COPY.checksSection(1) })).toBeNull();
  // Fixing one from the filtered list keeps the count true.
  undo.mockImplementationOnce(async (_jobId: string, ordinal: number) => putBack(ordinal));
  await user.click(card('Photo b').getByRole('button', { name: COPY.undo }));
  expect(await screen.findByText(COPY.undoAllSummary(2, 2))).toBeTruthy();
  await user.click(screen.getByRole('button', { name: COPY.undoAllShowAll }));
  expect(screen.getAllByRole('heading', { level: 4 }).filter(h => h.textContent?.startsWith('Photo'))).toHaveLength(5);
  expect(screen.getByRole('region', { name: COPY.checksSection(1) })).toBeTruthy();
});

for (const how of ['Stop', 'closing the dialog'] as const) {
  it(`${how} halts before the next photo and leaves the rest kept`, async () => {
    let finish!: () => void;
    undo.mockImplementationOnce(async (_jobId: string, ordinal: number) => {
      await new Promise<void>(resolve => { finish = resolve; });
      return putBack(ordinal);
    }).mockImplementation(async (_jobId: string, ordinal: number) => putBack(ordinal));
    const footer = renderReview();
    const { user, dialog } = await openUndoAll(footer, 4);
    await user.click(dialog.getByRole('button', { name: COPY.undoAllConfirm }));
    await waitFor(() => expect(undo).toHaveBeenCalledTimes(1));
    expect(footer.getByText(COPY.undoAllProgress(0, 4))).toBeTruthy();
    if (how === 'Stop') {
      expect(dialog.getByRole('button', { name: COPY.undoAllStop }).className).toBe(BUTTON_SECONDARY_LARGE);
      await user.click(dialog.getByRole('button', { name: COPY.undoAllStop }));
      expect(dialog.getByText(COPY.undoAllStopping)).toBeTruthy();
    } else {
      fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    }
    await act(async () => { finish(); });
    expect(await screen.findByText(COPY.undoAllSummary(1, 3))).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(card('Photo a').getByText(COPY.undone)).toBeTruthy();
    for (const id of ['b', 'c', 'd']) expect(card(`Photo ${id}`).getByText(COPY.kept)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: COPY.undoAllShowThose }));
    expect(screen.queryByRole('heading', { name: 'Photo a' })).toBeNull();
    await user.click(footer.getByRole('button', { name: REVIEW_COPY.moreLabel }));
    expect(await screen.findByRole('menuitem', { name: COPY.undoAllKept(3) })).toBeTruthy();
  });
}

it('keeps the sticky review bar flush against the dialog body and scrolls the Undo All receipt into view with focus', async () => {
  undo.mockImplementation(async (_jobId: string, ordinal: number) => putBack(ordinal));
  const scrollIntoView = vi.fn();
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scrollIntoView;
  try {
    const footer = renderReview();
    const nav = await screen.findByRole('navigation', { name: REVIEW_COPY.navigation });
    const header = nav.closest<HTMLElement>('[data-project-method-review-header]')!;
    expect(header.className).toContain('-top-4');
    expect(header.className).not.toContain('-mx-4');
    expect(screen.getByRole('heading', { name: COPY.checksSection(1) }).className).toContain('scroll-mt-16');

    const { user, dialog } = await openUndoAll(footer, 4);
    await user.click(dialog.getByRole('button', { name: COPY.undoAllConfirm }));
    const summaryText = await screen.findByText(COPY.undoAllSummary(4, 0));
    const receipt = summaryText.closest('[data-project-method-undo-all-summary="true"]') as HTMLElement;
    expect(receipt).toBeTruthy();
    expect(receipt.className).toContain('scroll-mt-16');
    await waitFor(() => {
      expect(document.activeElement).toBe(summaryText);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
    });
  } finally {
    Element.prototype.scrollIntoView = originalScrollIntoView;
  }
});
