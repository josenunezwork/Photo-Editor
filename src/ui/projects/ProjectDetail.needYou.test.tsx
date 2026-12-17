// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { rememberCatalogueCheckSession } from './catalogue-flow/catalogueCheckSession';
import { ProjectDetail } from './ProjectDetail';

// The one-at-a-time check strip is retired from the page: held photos are decided by group on the grid.

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async (original) => ({
  ...(await original<typeof import('@/lib/library/projectDocuments')>()), snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async (original) => ({
  ...(await original<typeof import('@/lib/library/storageUsage')>()), estimateBrowserStorage: vi.fn(async () => null),
}));
const strip = vi.hoisted(() => ({ mounts: 0 }));
vi.mock('@/ui/projects/catalogue-flow/CatalogueCheckStrip', () => ({
  CatalogueCheckStrip: () => { strip.mounts += 1; return <section data-catalogue-check-strip="job" />; },
  CatalogueNeedYou: () => null,
}));

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const project: LibraryProject = {
  id: 'project-need-you', name: 'Need you project', createdAt: 1, updatedAt: 20,
  documents: [{ id: 'r1', title: 'Photo', width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'head', fidelity: 'editable' }, storageBytes: 80, revisionAtAdd: 1 }],
};

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  await saveProject(project);
  strip.mounts = 0;
  // A strip left open earlier in the session used to reopen with the page.
  rememberCatalogueCheckSession(project.id, { jobId: 'job', refId: 'r1' });
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
});
afterEach(() => {
  cleanup();
  rememberCatalogueCheckSession(project.id, null);
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
});

it('the project page has no check strip, even with one remembered from earlier in the session', async () => {
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider>
    <ProjectDetail project={project} onBack={vi.fn()} onDialogOpenChange={() => undefined} />
  </TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  await waitFor(() => expect(document.querySelector('[data-project-detail]')).not.toBeNull());
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(document.querySelector('[data-catalogue-check-strip]')).toBeNull();
  expect(strip.mounts).toBe(0);
});
