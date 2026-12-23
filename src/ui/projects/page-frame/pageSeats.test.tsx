// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobCoordinatorContextValue } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { publishAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { saveProject } from '@/lib/library/libraryDb';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { askProjectStanding } from '@/ui/projects/askProjectStanding';
import { pageSeats } from '@/ui/projects/page-frame/pageSeats';
import { ProjectDetail } from '@/ui/projects/ProjectDetail';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';

// The page's named openings, on the real page with the real Full Review behind them.

const mocks = vi.hoisted(() => ({ items: new Map<string, unknown[]>(), waiting: null as unknown }));
vi.mock('@/lib/automation/project/jobs/database', async (original) => ({
  ...(await original<typeof import('@/lib/automation/project/jobs/database')>()),
  automationJobsDatabase: {
    listItems: async (jobId: string) => ({ items: mocks.items.get(jobId) ?? [], corruptCount: 0 }),
    readMethodCandidate: async () => null,
    list: async () => ({ jobs: [], corruptCount: 0 }),
  },
}));
vi.mock('@/ui/projects/useProjectWaiting', async (original) => ({
  ...(await original<typeof import('@/ui/projects/useProjectWaiting')>()),
  useProjectWaiting: () => ({ waiting: mocks.waiting, secondaryWaiting: null, dismissNewPhotos: () => undefined }),
}));
vi.mock('@/ui/projects/SyncControls', () => ({
  CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null,
}));

const head = (id: string) => ({ headTileDocumentId: `t-${id}`, revisionAtAdd: null, versionCount: 0 });
const photo = (id: string) => ({ id, title: `Photo ${id}`, width: 640, height: 640, layerCount: 1, thumbnail: null, addedAt: 1, storageBytes: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${id}`, fidelity: 'editable' } }) as unknown as LibraryDocumentRef;
const project = { id: 'project-seats', name: 'Seats', createdAt: 1, updatedAt: 1,
  documents: ['a', 'b', 'c', 'd'].map(photo) } as LibraryProject;
const checks = (jobId: string): ProjectWaiting => ({ label: '2 need a check', destination: { kind: 'review', jobId, section: 'checks' } });

/** A run that held every one of its photos, as the jobs store and its ledger hold it. */
async function heldRun(jobId: string, createdAt: number, held: Readonly<Record<string, string>>, status = 'succeeded'): Promise<AutomationJobRecord> {
  const ids = Object.keys(held);
  mocks.items.set(jobId, ids.map((id, ordinal) => ({ jobId, ordinal, attachmentId: `m:${ordinal}`, documentRefId: id, startedAt: 1, endedAt: 2,
    exportCount: 0, status: 'skipped', needsCheck: true, skipReason: 'x', methodFailureSourceHead: head(id),
    methodFailureJson: JSON.stringify({ failures: [held[id]] }) })));
  return { id: jobId, status, createdAt, updatedAt: createdAt, control: { kind: 'none' },
    lease: status === 'running' ? { ownerId: 'tab', expiresAt: Date.now() + 60_000 } : null,
    batchSummary: { total: ids.length, completed: ids.length, processed: ids.length, succeeded: 0, skipped: ids.length, failed: 0, remaining: 0, nextOrdinal: ids.length, activeOrdinal: null },
    plan: { kind: 'project-method-v1', recipeId: 'look', recipeVersion: 1, target: { kind: 'project', projectId: project.id }, attachments: [],
      projectMethod: { versionJson: JSON.stringify(await sampleTestVersion()), projectCreatedAt: 1, targets: ids.map(id => ({ documentRefId: id, ...head(id) })) } },
  } as unknown as AutomationJobRecord;
}

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
async function mount(jobs: readonly AutomationJobRecord[]) {
  await saveProject(project);
  useAutomationJobsStore.setState({ jobs: [...jobs], hydrationState: 'ready' });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider>
    <ProjectDetail project={project} onBack={vi.fn()} onDialogOpenChange={() => undefined} />
  </TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
}
const bandButton = (name: RegExp) => [...document.querySelectorAll<HTMLButtonElement>('[data-catalogue-band] button')].find(item => name.test(item.textContent ?? ''));
const reviewed = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"] [data-project-method-result]')].map(card => card.dataset.projectMethodResult).sort();

beforeEach(() => {
  publishAutomationJobCoordinator({} as AutomationJobCoordinatorContextValue);
  localStorage.clear();
  mocks.items.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  useEditorStore.setState({ hubOpen: true });
});
afterEach(() => {
  cleanup();
  publishAutomationJobCoordinator(null);
  useAutomationJobsStore.setState({ jobs: [] });
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
});

it('Review opens the photos of the run it names, not the first button of the run on the grid', async () => {
  const older = await heldRun('older', 5, { a: 'overlay-text', b: 'overlay-text' });
  const newest = await heldRun('newest', 9, { c: 'cropped-at-source-frame', d: 'cropped-at-source-frame' });
  mocks.waiting = checks('older');
  await mount([newest, older]);
  await waitFor(() => expect(document.querySelector('[data-need-you-action]')).not.toBeNull());
  fireEvent.click(bandButton(/^Review/)!);
  await waitFor(() => expect(reviewed()).toEqual(['a', 'b']));
});

it('Ask’s way to the held photos opens the same ones', async () => {
  const run = await heldRun('run', 5, { a: 'overlay-text', b: 'overlay-text' });
  mocks.waiting = checks('run');
  await mount([run]);
  await waitFor(() => expect(askProjectStanding(project.id)?.actions.onShowHeld).toBeTruthy());
  act(() => askProjectStanding(project.id)!.actions.onShowHeld!('run'));
  await waitFor(() => expect(reviewed()).toEqual(['a', 'b']));
});

it('an empty seat, and any seat of a project whose page is not on screen, opens nothing', async () => {
  const run = await heldRun('run', 5, { a: 'overlay-text' });
  await mount([run]);
  await waitFor(() => expect(pageSeats(project.id).openReviewDesk).not.toBe(pageSeats('elsewhere').openReviewDesk));
  expect(pageSeats(project.id).openSetResults({ setId: 'set' })).toBe(false);
  expect(pageSeats('elsewhere').openReviewDesk({ jobId: 'run' })).toBe(false);
  expect(pageSeats('elsewhere').runLookOn({ photoIds: ['a'] })).toBe(false);
  cleanup();
  expect(pageSeats(project.id).openReviewDesk({ jobId: 'run' })).toBe(false);
});
