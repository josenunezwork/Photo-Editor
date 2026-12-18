// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { clearProjectAskFixNote, projectAskFixNoteFor } from '@/lib/library/projectAskFixNote';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { createProjectMethodGroupDecisions } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';

// The project grid's grouped "need you" row with the real queue, Fix ledger and decision store behind it.

const items = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.list, corruptCount: 0 }),
  readMethodCandidate: async () => null,
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
const { CatalogueNeedYou } = await import('./CatalogueCheckStrip');
const { resetPendingProjectMethodFixes } = await import('@/ui/projects/project-methods-lazy/ProjectMethodFixMenu');

const JOB = 'job-1';
// Two photos held at the frame's edge, one for text over the product.
const FAILURES = ['cropped-at-source-frame', 'overlay-text', 'cropped-at-source-frame'];
const refId = (ordinal: number) => `p${String(ordinal)}`;
const head = (key: string) => ({ headTileDocumentId: `t-${key}`, revisionAtAdd: null, versionCount: 0 });
const photo = (id: string) => ({ id, title: `Photo ${id}`, width: 640, height: 640, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${id}` } }) as LibraryDocumentRef;
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: FAILURES.map((_, i) => photo(refId(i))) } as LibraryProject;

beforeEach(async () => {
  localStorage.clear();
  resetPendingProjectMethodFixes();
  items.list = FAILURES.map((failure, ordinal) => ({ jobId: JOB, ordinal, attachmentId: `m:${String(ordinal)}`,
    documentRefId: refId(ordinal), startedAt: 1, endedAt: 2, exportCount: 0, status: 'skipped', needsCheck: true, skipReason: 'x',
    methodFailureSourceHead: head(refId(ordinal)), methodFailureJson: JSON.stringify({ failures: [failure] }) }));
  const versionJson = JSON.stringify(await sampleTestVersion());
  useAutomationJobsStore.setState({ jobs: [{ id: JOB, status: 'succeeded', lease: null, updatedAt: 1,
    plan: { kind: 'project-method-v1', recipeId: 'look', target: { kind: 'project', projectId: project.id },
      projectMethod: { versionJson, projectCreatedAt: 1, targets: FAILURES.map((_, i) => ({ documentRefId: refId(i), ...head(refId(i)) })) } } }] as unknown as AutomationJobRecord[] });
});
afterEach(() => {
  cleanup();
  clearProjectAskFixNote(project.id);
  useAutomationJobsStore.setState({ jobs: [] });
});

function mount(onOpenInAsk = vi.fn(() => true)) {
  render(<CatalogueNeedYou project={project} jobId={JOB} held={project.documents} runOrdinal={id => Number(id.slice(1))}
    renderTile={ref => <span data-testid={`tile-${ref.id}`}>{ref.title}</span>} onOpenInAsk={onOpenInAsk} />);
  return onOpenInAsk;
}
/** The group headed by this reason, once the run's rows are read and the photos have their reasons. */
async function group(reason: string) {
  await waitFor(() => expect(document.querySelector(`[data-need-you-group="${reason}"]`)).not.toBeNull());
  return document.querySelector<HTMLElement>(`[data-need-you-group="${reason}"]`)!;
}
const stored = () => {
  const read = createProjectMethodGroupDecisions(project).load(JOB);
  return read.ok ? [...read.records.values()].map(record => [record.documentRefId, record.kind]).sort() : null;
};

it('groups held photos by reason, each with Fix with Ask, Use Originals (n) and Leave Out (n), and no check strip', async () => {
  mount();
  const edge = await group('cropped-at-edge');
  const text = await group('overlay-text');
  expect(within(edge).getAllByRole('button').map(button => button.textContent)).toEqual(['Fix with Ask', 'Use Originals (2)', 'Leave Out (2)']);
  expect(within(text).getAllByRole('button').map(button => button.textContent)).toEqual(['Fix with Ask', 'Use Originals (1)', 'Leave Out (1)']);
  expect(within(edge).getAllByTestId(/^tile-/).map(tile => tile.dataset.testid)).toEqual(['tile-p0', 'tile-p2']);
  expect(document.querySelector('[data-catalogue-check-strip]')).toBeNull();
  expect(document.querySelector('kbd')).toBeNull();
});

it('Use Originals records Review\'s own decision for every photo of the group, and Undo takes them back', async () => {
  mount();
  await userEvent.click(within(await group('cropped-at-edge')).getByRole('button', { name: 'Use Originals (2)' }));
  expect(stored()).toEqual([['p0', 'original'], ['p2', 'original']]);
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(stored()).toEqual([]);
});

it('Leave Out records the left-out decision for that group only', async () => {
  mount();
  await userEvent.click(within(await group('overlay-text')).getByRole('button', { name: 'Leave Out (1)' }));
  expect(stored()).toEqual([['p1', 'omit']]);
});

it('Fix with Ask opens the group\'s first photo in Ask with the group\'s reason as its opening note', async () => {
  const onOpenInAsk = mount();
  await userEvent.click(within(await group('cropped-at-edge')).getByRole('button', { name: 'Fix with Ask' }));
  expect(onOpenInAsk).toHaveBeenCalledExactlyOnceWith('p0');
  expect(projectAskFixNoteFor(project.id, project.documents[0]!)).toMatchObject({ documentRefId: 'p0', kind: 'cropped-at-edge', jobId: JOB });
  expect(stored()).toEqual([]);
});
