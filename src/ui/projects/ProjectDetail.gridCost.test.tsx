// @vitest-environment jsdom
/** What a press and a status tick cost the project page with 500 photos: calls, not milliseconds. */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';

const calls = vi.hoisted(() => ({ tilesBuilt: 0, gridOrdered: 0 }));
vi.mock('./SyncControls', () => ({ CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null }));
vi.mock('./ProjectGridThumbnail', () => ({ ProjectGridThumbnail: () => null }));
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()), snapshotBytesForRefs: async () => 0,
}));
vi.mock('@/lib/library/storageUsage', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()), estimateBrowserStorage: async () => null,
}));
// The page asks this once for each tile it builds.
vi.mock('./projectEditExport', async importOriginal => {
  const actual = await importOriginal<typeof import('./projectEditExport')>();
  return { ...actual, projectDocumentHasEdits: (...args: Parameters<typeof actual.projectDocumentHasEdits>) => {
    calls.tilesBuilt += 1;
    return actual.projectDocumentHasEdits(...args);
  } };
});
vi.mock('./catalogue-flow/resultGridOrder', async importOriginal => {
  const actual = await importOriginal<typeof import('./catalogue-flow/resultGridOrder')>();
  return { ...actual, resultGridOrder: (...args: Parameters<typeof actual.resultGridOrder>) => {
    calls.gridOrdered += 1;
    return actual.resultGridOrder(...args);
  } };
});

import { ProjectDetail } from './ProjectDetail';

const COUNT = 500;
const documents = Array.from({ length: COUNT }, (_, index): LibraryDocumentRef => ({
  id: `ref-${index}`, title: `Product ${index}`, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: COUNT - index,
  source: { kind: 'snapshot', tileDocumentId: `tile-${index}` },
}));
const job = (updatedAt: number) => ({
  id: 'job-cost', status: 'succeeded', createdAt: 100, updatedAt, control: { kind: 'none' }, lease: null,
  plan: { kind: PROJECT_METHOD_JOB_KIND, recipeId: 'look-1', recipeVersion: 1, target: { kind: 'project', projectId: 'cost' }, attachments: [],
    projectMethod: { projectCreatedAt: 1, targets: documents.map(doc => ({ documentRefId: doc.id })) } },
}) as unknown as AutomationJobRecord;
/** The first `held` photos need the person; the rest are ready. */
const itemsWith = (held: number) => documents.map((doc, ordinal) => ({
  ordinal, documentRefId: doc.id, startedAt: 150,
  ...(ordinal < held ? { status: 'skipped' } : { status: 'succeeded', methodResult: { resultId: `res-${ordinal}` } }),
})) as unknown as AutomationJobItem[];

function Page() {
  const project = useLibraryStore(state => state.projects[0]!);
  return <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={project} />;
}
async function open(held: number) {
  const listItems = vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items: itemsWith(held), corruptCount: 0 });
  useAutomationJobsStore.setState({ jobs: [job(200)], hydrationState: 'ready' });
  useLibraryStore.setState({ projects: [{ id: 'cost', name: 'Cost', createdAt: 1, updatedAt: 1, documents }], hubSection: 'projects', hubProjectId: 'cost',
    hubSearchHitRefId: null, cullRequest: null, projectAutomationProjectId: null });
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><Page /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  return listItems;
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });

// jsdom has no layout; a 1200 × 800 pane over 170 px tiles is what makes the grid mount a window and not all 500.
const isPane = (element: Element) => element.hasAttribute('data-project-detail');
const isGrid = (element: Element) => element.hasAttribute('data-project-doc-grid');
beforeEach(() => {
  localStorage.clear();
  useEditorStore.setState({ hubOpen: true });
  Element.prototype.scrollIntoView = () => undefined;
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) { return isPane(this) || isGrid(this) ? 1200 : 0; });
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) { return isPane(this) ? 800 : 0; });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.hasAttribute('data-project-doc-tile') ? 170 : 0; });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const top = isGrid(this) ? 400 : 0;
    const height = isPane(this) ? 800 : 0;
    return { x: 0, y: top, top, left: 0, right: 1200, bottom: top + height, width: 1200, height, toJSON: () => ({}) };
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); useAutomationJobsStore.setState({ jobs: [] }); });

it('builds no tile for the held photos behind the need-you lines when a photo is selected', async () => {
  await open(COUNT - 10);
  await waitFor(() => expect(document.querySelector('[data-catalogue-need-you]')).not.toBeNull(), { timeout: 10_000 });
  await settle();
  const button = document.querySelector<HTMLButtonElement>(`[data-project-photo-target="ref-${COUNT - 1}"]`)!;
  calls.tilesBuilt = 0;
  fireEvent.click(button);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(calls.tilesBuilt).toBeGreaterThan(0);
  // The page renders a few times for one press; each builds the ten photos of the grid and nothing for the 490 held.
  expect(calls.tilesBuilt).toBeLessThan(100);
});

it('does not order the grid again when a status tick changes no photo', async () => {
  const listItems = await open(0);
  await waitFor(() => expect(document.querySelector('[data-project-look-state="ready"]')).not.toBeNull());
  await settle();
  calls.gridOrdered = 0;
  const reads = listItems.mock.calls.length;
  act(() => useAutomationJobsStore.setState({ jobs: [job(300)] }));
  await waitFor(() => expect(listItems.mock.calls.length).toBeGreaterThan(reads));
  await settle();
  expect(calls.gridOrdered).toBe(0);
});
