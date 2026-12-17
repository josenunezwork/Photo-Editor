// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

// Review's landing finds the click-the-product control by its attribute, not its words, and skips a disabled one.

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  listItemsSince: async (_id: string, from: number, to: number) => ({ items: items.value.slice(from, to), corruptCount: 0 }),
  readMethodCandidate: async () => null,
  readProjectMethodMarkSetJson: async () => null,
} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', () => ({ keepProjectMethodResults: vi.fn(), undoProjectMethodResult: vi.fn(),
  reconcileProjectMethodKeep: vi.fn(), reconcileProjectMethodUndo: vi.fn() }));
const ports = vi.hoisted(() => ({ publish: vi.fn(), undo: vi.fn(), readSource: vi.fn(), estimatePublication: vi.fn(async () => 40),
  estimatePublications: vi.fn(async () => new Map()), checkRekeepSource: vi.fn(async () => null), rekeepCardState: vi.fn(() => null) }));
vi.mock('./projectMethodKeepHost', () => ({
  projectMethodKeepPorts: () => ports,
  projectMethodRekeepCardState: ports.rekeepCardState,
  withBulkProjectMethodKeepPorts: (_actions: CanvasActions, run: (value: typeof ports) => unknown) => run(ports),
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
// The cards offer a control whose words are not the current copy; the mode picks what the card holds.
const fake = vi.hoisted(() => ({ mode: 'attribute' as 'attribute' | 'words-only' | 'disabled' }));
vi.mock('./ProjectMethodNeedCheckGroups', async importOriginal => ({
  ...await importOriginal<typeof import('./ProjectMethodNeedCheckGroups')>(),
  ProjectMethodNeedCheckGroups: (props: { rows: readonly { ordinal: number; documentRefId: string }[] }) => <ul>{props.rows.map(row =>
    <li data-project-method-result={row.documentRefId} key={row.ordinal} tabIndex={-1}>
      <button type="button">Something else</button>
      {fake.mode === 'words-only'
        ? <button type="button">{REVIEW_COPY.pointCutout}</button>
        : <button data-project-method-point-cutout="true" disabled={fake.mode === 'disabled'} type="button">Click the item</button>}
    </li>)}</ul>,
}));
const { ProjectMethodReview } = await import('./ProjectMethodReview');

const ids = ['a', 'b', 'c'];
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
const held = (ordinal: number) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: ids[ordinal], status: 'skipped',
  startedAt: 1, endedAt: 2, exportCount: 0, needsCheck: true, skipReason: 'x', methodFailureJson: JSON.stringify({ failures: ['cropped-at-source-frame'] }) });

beforeEach(async () => {
  items.value = [held(0), held(1), held(2)];
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1, plan: { projectMethod: {
    versionJson: JSON.stringify(await sampleTestVersion()), targets: ids.map(id => ({ documentRefId: id })),
  } } } as unknown as AutomationJobRecord] });
});
afterEach(() => { cleanup(); document.querySelectorAll('footer').forEach(footer => footer.remove()); useAutomationJobsStore.setState({ jobs: [] }); });

const renderReview = () => {
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} initialSection="checks" focusRefId="b" />);
};
const card = async () => (await screen.findAllByRole('listitem')).find(item => item.dataset.projectMethodResult === 'b')!;

it('focuses the control marked as click-the-product when its words differ from the copy', async () => {
  fake.mode = 'attribute';
  renderReview();
  const target = await card();
  await waitFor(() => expect(document.activeElement).toBe(within(target).getByRole('button', { name: 'Click the item' })));
});

it('does not pick an unmarked button that only carries the words', async () => {
  fake.mode = 'words-only';
  renderReview();
  const target = await card();
  await waitFor(() => expect(document.activeElement).toBe(target));
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(document.activeElement).toBe(target);
});

it('leaves focus on the card when the marked control is disabled', async () => {
  fake.mode = 'disabled';
  renderReview();
  const target = await card();
  await waitFor(() => expect(document.activeElement).toBe(target));
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(document.activeElement).toBe(target);
});
