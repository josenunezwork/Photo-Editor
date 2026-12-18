// @vitest-environment jsdom
// Review's Keep over drafts the saved look's newer version refuses: each card gives its true reason, and the way back
// (the updated look) is offered and works. A draft refused for an editor update keeps its own sentence.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as snapshots from '@/lib/library/projectDocuments';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { STALE_PROJECT_LOOK_MESSAGE } from '@/lib/automation/project/jobs/projectMethodStaleResult';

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
const card = (id: string) => within(screen.getByRole('heading', { name: `Photo ${id}` }).closest('li')!);

function renderReview(onApplyUpdatedLook: () => void) {
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project}
    onApplyUpdatedLook={onApplyUpdatedLook} />);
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

it('names an earlier look on its card, keeps the editor sentence for an editor update, and offers the updated look', async () => {
  const applyUpdated = vi.fn();
  const footer = renderReview(applyUpdated);
  keep.mockImplementationOnce(async (_jobId: string, ordinals: readonly number[], given: { onStaleLook?: (ordinal: number, reason: string) => void },
    notify: (ordinal: number, outcome: string, done: number) => Promise<void>) => {
    items.value[0] = ready(0, { methodKeep: { state: 'kept', operationId: 'keep-0' } });
    await notify(0, 'kept', 1);
    given.onStaleLook?.(1, 'look-changed');
    given.onStaleLook?.(2, 'editor-updated');
    return ordinals.map(ordinal => ordinal === 0 ? 'kept' : 'stale-look');
  });
  const keepAll = await footer.findByRole('button', { name: COPY.keepPassing(3) });
  await waitFor(() => expect((keepAll as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(keepAll);
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(card('b').getByText(COPY.keptWithEarlierLookOne)).toBeTruthy());
  expect(card('b').queryByText(STALE_PROJECT_LOOK_MESSAGE)).toBeNull();
  expect(card('c').getByText(STALE_PROJECT_LOOK_MESSAGE)).toBeTruthy();
  const banner = document.querySelector<HTMLElement>('[data-project-method-earlier-look]')!;
  expect(banner.textContent).toContain(COPY.earlierLookBanner);
  fireEvent.click(within(banner).getByRole('button', { name: COPY.applyUpdatedLook }));
  expect(applyUpdated).toHaveBeenCalledTimes(1);
});
