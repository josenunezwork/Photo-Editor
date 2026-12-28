// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { createProjectMethodGroupDecisions } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';

// Monday's run left two photos open and one set aside; Tuesday's run covered only the new photo.
const items = vi.hoisted(() => ({ byJob: {} as Record<string, unknown[]> }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async (jobId: string) => ({ items: items.byJob[jobId] ?? [], corruptCount: 0 }), readMethodCandidate: async () => null,
} }));
vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
const { CatalogueNeedYouRuns } = await import('./CatalogueNeedYouRuns');
const { setAsideHold } = await import('@/ui/projects/projectMethodReviewHolds');

const head = (id: string) => ({ headTileDocumentId: `t-${id}`, revisionAtAdd: null, versionCount: 0 });
const photo = (id: string) => ({ id, title: `Photo ${id}`, width: 640, height: 640, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${id}` } }) as LibraryDocumentRef;
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: ['a', 'b', 'vase', 'new'].map(photo) } as LibraryProject;
const RUNS = { monday: ['a', 'b', 'vase'], tuesday: ['new'] } as const;
const check = (jobId: string, ordinal: number, id: string, failure: string) => ({ jobId, ordinal, attachmentId: `m:${String(ordinal)}`, documentRefId: id,
  startedAt: 1, endedAt: 2, exportCount: 0, status: 'skipped', needsCheck: true, skipReason: 'x', methodFailureSourceHead: head(id),
  methodFailureJson: JSON.stringify({ failures: [failure] }) });

beforeEach(async () => {
  localStorage.clear();
  useLibraryStore.setState({ projects: [project] });
  items.byJob = { monday: [check('monday', 0, 'a', 'overlay-text'), check('monday', 1, 'b', 'overlay-text')], tuesday: [check('tuesday', 0, 'new', 'cropped-at-source-frame')] };
  const versionJson = JSON.stringify(await sampleTestVersion());
  useAutomationJobsStore.setState({ jobs: Object.entries(RUNS).map(([id, refs], index) => ({ id, status: 'succeeded', lease: null, updatedAt: 1, createdAt: index + 1,
    plan: { kind: 'project-method-v1', recipeId: 'look', target: { kind: 'project', projectId: 'p' },
      projectMethod: { versionJson, projectCreatedAt: 1, targets: refs.map(ref => ({ documentRefId: ref, ...head(ref) })) } } })) as unknown as AutomationJobRecord[] });
});
afterEach(() => { cleanup(); useAutomationJobsStore.setState({ jobs: [] }); });

it('photos of the run before the newest keep their reasons, their decisions and their Put Back', async () => {
  expect(setAsideHold(project, 'monday', 2, 'vase', true)).not.toBe(false);
  const states = new Map([['a', 'needs-check'], ['b', 'needs-check'], ['vase', 'held'], ['new', 'needs-check']]);
  const open = vi.fn();
  render(<CatalogueNeedYouRuns project={project} jobId="tuesday" held={project.documents} states={states} ownStates={new Map([...states, ['vase', 'ready']])}
    runOrdinal={id => id === 'new' ? 0 : undefined} renderTile={ref => <span>{ref.title}</span>} onOpenFullReview={open} />);
  const monday = await waitFor(() => {
    const block = document.querySelector<HTMLElement>('[data-catalogue-need-you="monday"]');
    expect(block?.querySelector('[data-need-you-group="overlay-text"]')).toBeTruthy();
    return block!;
  });
  expect(within(monday).getByRole('heading', { name: '2 need you from an earlier run' })).toBeTruthy();
  expect(within(monday).getByText('You set aside · 1')).toBeTruthy();
  const tuesday = document.querySelector<HTMLElement>('[data-catalogue-need-you="tuesday"]')!;
  expect(within(tuesday).getByRole('heading', { name: '1 needs you' })).toBeTruthy();
  expect(within(tuesday).queryByText(/You set aside/)).toBeNull();

  await userEvent.click(within(monday).getByRole('button', { name: 'Leave Out (2)' }));
  const stored = createProjectMethodGroupDecisions(project).load('monday');
  expect(stored.ok && [...stored.records.values()].map(record => [record.documentRefId, record.kind])).toEqual([['a', 'omit'], ['b', 'omit']]);
  await userEvent.click(within(monday).getByRole('button', { name: 'Put Back' }));
  expect(screen.queryByText('You set aside · 1')).toBeNull();
});
