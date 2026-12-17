// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

// Review opened from the check strip lands on the photo the strip showed (focusRefId), not on the section heading.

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
// One case swaps the real groups for cards in a collapsed reason group that offer the click-the-product control.
const fake = vi.hoisted(() => ({ on: false }));
vi.mock('./ProjectMethodNeedCheckGroups', async importOriginal => {
  const module = await importOriginal<typeof import('./ProjectMethodNeedCheckGroups')>();
  const Groups = (props: ComponentProps<typeof module.ProjectMethodNeedCheckGroups>) => fake.on
    ? <details data-testid="reason-group"><summary>Outline</summary><ul>{props.rows.map(row => <li data-project-method-result={row.documentRefId} key={row.ordinal} tabIndex={-1}>
      <button data-project-method-point-cutout="true" type="button">{REVIEW_COPY.pointCutout}</button>
    </li>)}</ul></details>
    : <module.ProjectMethodNeedCheckGroups {...props} />;
  return { ...module, ProjectMethodNeedCheckGroups: Groups };
});
const { ProjectMethodReview } = await import('./ProjectMethodReview');

const ids = ['a', 'b', 'c', 'd'];
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
const item = (ordinal: number, status: string, extra: object = {}) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: ids[ordinal],
  status, startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, ...extra });
const held = (ordinal: number) => item(ordinal, 'skipped', { needsCheck: true, skipReason: 'x',
  methodFailureJson: JSON.stringify({ failures: ['cropped-at-source-frame'] }) });

beforeEach(async () => {
  fake.on = false;
  // a is ready; b, c and d need a check.
  items.value = [item(0, 'succeeded', { methodResult: {} }), held(1), held(2), held(3)];
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1, plan: { projectMethod: {
    versionJson: JSON.stringify(await sampleTestVersion()), targets: ids.map(id => ({ documentRefId: id })),
  } } } as unknown as AutomationJobRecord] });
});
afterEach(() => { cleanup(); document.querySelectorAll('footer').forEach(footer => footer.remove()); useAutomationJobsStore.setState({ jobs: [] }); });

const renderReview = (props: Partial<ComponentProps<typeof ProjectMethodReview>>) => {
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} initialSection="checks" {...props} />);
};
const card = async (id: string) => (await screen.findByRole('heading', { name: `Photo ${id}` })).closest('li')!;
const checksHeading = () => document.getElementById('method-review-checks');

it('lands on the shown photo\'s own card, not the heading or the card after it', async () => {
  renderReview({ focusRefId: 'c' });
  const target = await card('c');
  await waitFor(() => expect(document.activeElement).toBe(target));
  expect(document.activeElement).not.toBe(checksHeading());
});

it('falls back to the Need a check heading for a photo that is no longer held', async () => {
  renderReview({ focusRefId: 'a' });
  await card('b');
  await waitFor(() => expect(document.activeElement).toBe(checksHeading()));
});

it('falls back to the heading for an unknown photo', async () => {
  renderReview({ focusRefId: 'gone' });
  await card('b');
  await waitFor(() => expect(document.activeElement).toBe(checksHeading()));
});

it('keeps focusAfterRefId: returning from Ask lands on the following card, and wins over focusRefId', async () => {
  renderReview({ focusAfterRefId: 'b', focusRefId: 'b' });
  const next = await card('c');
  await waitFor(() => expect(document.activeElement).toBe(next));
});

it('opens a collapsed reason group and focuses the card\'s click-the-product control', async () => {
  fake.on = true;
  renderReview({ focusRefId: 'c' });
  const group = await screen.findByTestId('reason-group') as HTMLDetailsElement;
  expect(group.open).toBe(false);
  const target = group.querySelector<HTMLElement>('[data-project-method-result="c"]')!;
  await waitFor(() => expect(document.activeElement).toBe(within(target).getByRole('button', { name: REVIEW_COPY.pointCutout })));
  expect(group.open).toBe(true);
});
