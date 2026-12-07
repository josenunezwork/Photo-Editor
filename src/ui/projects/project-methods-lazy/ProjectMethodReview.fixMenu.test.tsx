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
import { loadFixes } from '@/ui/projects/projectMethodFixes';
import { loadHolds } from '@/ui/projects/projectMethodReviewHolds';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_FIX_COPY as FIX_COPY } from './projectMethodFixCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const engine = vi.hoisted(() => ({ phase: 'absent' }));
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
  undoProjectMethodResult: vi.fn(),
  reconcileProjectMethodKeep: vi.fn(),
  reconcileProjectMethodUndo: vi.fn(),
}));
vi.mock('./projectMethodKeepHost', () => ({ projectMethodKeepPorts: () => ports, withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run(ports), projectMethodRekeepCardState: ports.rekeepCardState }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: engine.phase }), subscribe: () => () => undefined,
} }));
const { ProjectMethodReview } = await import('./ProjectMethodReview');
const { resetPendingProjectMethodFixes } = await import('./ProjectMethodFixMenu');

type State = 'ready' | 'check';
const id = (ordinal: number) => `p${ordinal}`;
const title = (ordinal: number) => `Photo ${ordinal}`;
const head = (ordinal: number) => ({ headTileDocumentId: `t-${ordinal}`, revisionAtAdd: null, versionCount: 0 });
const row = (ordinal: number, state: State) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: id(ordinal),
  startedAt: 1, endedAt: 2, exportCount: 0,
  ...(state === 'check' ? { status: 'skipped', needsCheck: true, skipReason: 'x', methodFailureSourceHead: head(ordinal),
    methodFailureJson: JSON.stringify({ failures: ['cropped-at-source-frame'] }) }
    : { status: 'succeeded', skipReason: null, methodResult: { sourceHead: head(ordinal) } }) });
let project: LibraryProject;
const photo = (ordinal: number, versions = 0) => ({ id: id(ordinal), title: title(ordinal), width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: versions ? `t-${ordinal}-v${versions}` : `t-${ordinal}` },
  ...(versions ? { versions: Array.from({ length: versions }, (_, index) => ({ id: `v${index}` })) } : {}) });
const props = { onOpenInEditor: vi.fn(), onOpenInAsk: vi.fn() };

async function setup(states: readonly State[], extra: Record<string, unknown> = {}) {
  project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: states.map((_, ordinal) => photo(ordinal)) } as LibraryProject;
  items.value = states.map((state, ordinal) => row(ordinal, state));
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
    plan: { projectMethod: { versionJson: JSON.stringify(await sampleTestVersion()), projectCreatedAt: 1,
      targets: states.map((_, ordinal) => ({ documentRefId: id(ordinal), ...head(ordinal) })) } } } as unknown as AutomationJobRecord] });
  const footer = document.createElement('footer');
  document.body.append(footer);
  const view = render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} {...props} {...extra} />);
  await screen.findByRole('heading', { name: title(0) });
  return view;
}
const card = (ordinal: number) => document.querySelector<HTMLElement>(`[data-project-method-result="${id(ordinal)}"]`)!;
const trigger = (ordinal: number) => within(card(ordinal)).findByRole('button', { name: FIX_COPY.trigger });
const fixes = () => { const read = loadFixes(project); return read.ok ? read.fixes : null; };

beforeEach(() => {
  localStorage.clear();
  resetPendingProjectMethodFixes();
  engine.phase = 'absent';
  props.onOpenInEditor.mockReset();
  props.onOpenInAsk.mockReset();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(1e9);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
});
afterEach(() => { cleanup(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); keep.mockReset(); useAutomationJobsStore.setState({ jobs: [] }); });

it('offers Fix this photo on Ready cards inside the card’s single tab stop, beside Keep and Hold', async () => {
  await setup(['ready', 'ready']);
  const first = await trigger(0);
  const second = await trigger(1);
  expect(first.tabIndex).toBe(0);
  expect(second.tabIndex).toBe(-1);
  expect(within(card(0)).getByRole('button', { name: COPY.keep })).toBeTruthy();
  expect(within(card(0)).getByRole('button', { name: REVIEW_COPY.hold })).toBeTruthy();
});

it('Edit by hand opens the editor once and records a by-hand fix only after the photo has a new saved head', async () => {
  const user = userEvent.setup();
  const view = await setup(['ready', 'ready']);
  await user.click(await trigger(1));
  await user.click(await screen.findByRole('menuitem', { name: FIX_COPY.byHand }));
  expect(props.onOpenInEditor).toHaveBeenCalledTimes(1);
  expect(props.onOpenInEditor.mock.calls[0]![0]).toBe(id(1));
  expect(fixes()).toEqual([]);

  // The person saves an edit; Review sees the project again with a new head for that photo.
  project = { ...project, documents: [photo(0), photo(1, 1)] } as LibraryProject;
  view.rerender(<ProjectMethodReview actions={{} as CanvasActions} footerHost={document.querySelector('footer')} jobId="job" onDone={vi.fn()} project={project} {...props} />);
  await waitFor(() => expect(fixes()).toHaveLength(1));
  expect(fixes()![0]).toMatchObject({ jobId: 'job', ordinal: 1, documentRefId: id(1), kind: 'by-hand',
    recordedHead: { tileDocumentId: 't-1', revisionAtAdd: null, versionCount: 0 },
    fixedHead: { tileDocumentId: 't-1-v1', revisionAtAdd: null, versionCount: 1 } });
  // A hand-fixed photo leaves Ready for the "Fixed by you" section (fixedited), where it can be taken back.
  await waitFor(() => expect(document.querySelector('[data-project-method-fixed-by-you="true"]')).not.toBeNull());
  expect(document.querySelector('[data-project-method-fixed-by-you="true"]')!.textContent).toContain('Fixed by you (1)');
});

it('Use the original records an original fix and holds the Ready card so Keep All Ready skips it', async () => {
  const user = userEvent.setup();
  await setup(['ready', 'ready']);
  await user.click(await trigger(0));
  await user.click(await screen.findByRole('menuitem', { name: FIX_COPY.original }));
  await waitFor(() => expect(fixes()).toHaveLength(1));
  expect(fixes()![0]).toMatchObject({ ordinal: 0, kind: 'original', fixedHead: { tileDocumentId: 't-0', versionCount: 0 } });
  expect(within(card(0)).getByRole('button', { name: REVIEW_COPY.held })).toBeTruthy();
  const holds = loadHolds(project, 'job');
  expect(holds.ok && [...holds.holds.keys()]).toEqual([0]);

  await user.click(await trigger(0));
  await user.click(await screen.findByRole('menuitem', { name: FIX_COPY.clear }));
  await waitFor(() => expect(fixes()).toEqual([]));
});

it('Leave it out records a left-out fix on a Need-a-check card and resolves it as left out of the delivery', async () => {
  const user = userEvent.setup();
  await setup(['ready', 'check']);
  await user.click(await trigger(1));
  await user.click(await screen.findByRole('menuitem', { name: FIX_COPY.leftOut }));
  await waitFor(() => expect(fixes()).toHaveLength(1));
  expect(fixes()![0]).toMatchObject({ ordinal: 1, kind: 'left-out' });
  const decisions = JSON.parse(localStorage.getItem('gimpshop.projectMethodGroupDecisions:["p",1]') ?? 'null');
  expect(decisions?.entries).toMatchObject([{ ordinal: 1, documentRefId: id(1), kind: 'omit' }]);
});

it('hides Ask while the engine is disconnected and opens Ask only when the person chooses it', async () => {
  const user = userEvent.setup();
  await setup(['ready']);
  await user.click(await trigger(0));
  expect(await screen.findByRole('menuitem', { name: FIX_COPY.byHand })).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: new RegExp(FIX_COPY.ask) })).toBeNull();
  cleanup();

  engine.phase = 'connected';
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  try {
    await setup(['ready']);
    await user.click(await trigger(0));
    const ask = await screen.findByRole('menuitem', { name: new RegExp(FIX_COPY.ask) });
    expect(props.onOpenInAsk).not.toHaveBeenCalled();
    await user.click(ask);
    expect(props.onOpenInAsk).toHaveBeenCalledTimes(1);
    expect(props.onOpenInAsk).toHaveBeenCalledWith(id(0));
    expect(fixes()).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('X on a Ready card opens its Fix menu; J, K and H keep their meaning', async () => {
  await setup(['ready', 'ready']);
  await trigger(0);
  card(0).focus();
  fireEvent.keyDown(card(0), { key: 'j' });
  expect(document.activeElement).toBe(card(1));
  fireEvent.keyDown(card(1), { key: 'k' });
  expect(document.activeElement).toBe(card(0));
  fireEvent.keyDown(card(0), { key: 'h' });
  expect(within(card(0)).getByRole('button', { name: REVIEW_COPY.held })).toBeTruthy();
  fireEvent.keyDown(card(0), { key: 'x' });
  expect(await screen.findByRole('menuitem', { name: FIX_COPY.byHand })).toBeTruthy();
});

it('offers Fix this photo on a Need-a-check card', async () => {
  await setup(['ready', 'check']);
  expect(await trigger(1)).toBeTruthy();
});

const GROUP_COPY = { exportReviewed: 'Export Reviewed Selection…' };
// Export Reviewed lives in the footer's More menu.
const moreItem = async (name: string) => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More review actions' }), { key: 'Enter' });
  return screen.findByRole('menuitem', { name });
};

it('shows Export Reviewed Selection when the only resolution is a Use the original fix, and passes that photo', async () => {
  const user = userEvent.setup();
  const onExportReviewed = vi.fn();
  await setup(['ready', 'ready'], { onExportReviewed });
  const footer = document.querySelector('footer')!;
  expect(within(footer).queryByRole('button', { name: GROUP_COPY.exportReviewed })).toBeNull();
  await user.click(await trigger(0));
  await user.click(await screen.findByRole('menuitem', { name: FIX_COPY.original }));
  await waitFor(() => expect(fixes()).toHaveLength(1));
  fireEvent.click(await moreItem(GROUP_COPY.exportReviewed));
  expect(onExportReviewed).toHaveBeenCalledExactlyOnceWith([], [id(0)], expect.any(String), expect.any(Boolean));
  await user.click(await trigger(0));
  await user.click(await screen.findByRole('menuitem', { name: FIX_COPY.clear }));
  await waitFor(() => expect(fixes()).toHaveLength(0));
  fireEvent.keyDown(screen.getByRole('button', { name: 'More review actions' }), { key: 'Enter' });
  await screen.findAllByRole('menuitem');
  expect(screen.queryByRole('menuitem', { name: GROUP_COPY.exportReviewed })).toBeNull();
});

it('shows no Export Reviewed Selection without fixes, kept photos or group decisions', async () => {
  await setup(['ready', 'check'], { onExportReviewed: vi.fn() });
  expect(within(document.querySelector('footer')!).queryByRole('button', { name: GROUP_COPY.exportReviewed })).toBeNull();
});
