// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';
import * as menuMarks from './projectMenuMarks';
import { ProjectDetail } from './ProjectDetail';

// The photo menu ticks the flag a selection shares, and a photo outside the selection reads its own.

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async (original) => ({
  ...(await original<typeof import('@/lib/library/projectDocuments')>()), snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async (original) => ({
  ...(await original<typeof import('@/lib/library/storageUsage')>()), estimateBrowserStorage: vi.fn(async () => null),
}));
const doc = (id: string, flag?: 'pick' | 'reject'): LibraryDocumentRef => ({ id, title: id, width: 8, height: 8, layerCount: 1,
  thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'head-' + id, fidelity: 'editable' }, storageBytes: 80,
  revisionAtAdd: 1, ...(flag ? { flag } : {}) } as LibraryDocumentRef);
const project: LibraryProject = { id: 'project-many', name: 'Many project', createdAt: 1, updatedAt: 20,
  documents: [doc('a', 'pick'), doc('b', 'pick'), doc('c', 'pick'), doc('d', 'reject')] };
const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();

function mount() {
  function Detail() {
    const current = useLibraryStore(state => state.projects.find(item => item.id === project.id));
    return current ? <ProjectDetail project={current} onBack={vi.fn()} onDialogOpenChange={() => undefined} /> : null;
  }
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><Detail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
}
beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  await saveProject(project);
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
});

const tile = (id: string) => document.querySelector<HTMLElement>(`[data-project-doc-tile="${id}"]`)!;
const row = (name: string) => screen.getByRole('menuitem', { name: new RegExp('^' + name) });

async function selectThenOpen(selectIds: string[], openId: string) {
  mount();
  await waitFor(() => expect(tile('a')).not.toBeNull());
  const user = userEvent.setup();
  for (const id of selectIds) await user.keyboard('{Control>}').then(() => user.click(tile(id).querySelector('button')!)).finally(() => user.keyboard('{/Control}'));
  await user.pointer({ target: tile(openId), keys: '[MouseRight]' });
  await screen.findAllByRole('menuitem');
}

it('ticks Pick when a selection of three picks is opened from one of them', async () => {
  const spy = vi.spyOn(menuMarks, 'sharedMenuMarks');
  await selectThenOpen(['a', 'b', 'c'], 'b');
  expect(spy).toHaveBeenCalled();
  expect(spy.mock.calls.at(-1)![0].map(photo => photo.id).sort()).toEqual(['a', 'b', 'c']);
  expect(row(COPY.menu.pick).querySelector('[data-menu-mark="on"]')).not.toBeNull();
});

it('reads a photo outside the selection alone', async () => {
  const spy = vi.spyOn(menuMarks, 'sharedMenuMarks');
  await selectThenOpen(['a', 'b'], 'd');
  expect(spy.mock.calls.at(-1)![0].map(photo => photo.id)).toEqual(['d']);
  expect(row(COPY.menu.reject).querySelector('[data-menu-mark="on"]')).not.toBeNull();
  expect(row(COPY.menu.pick).querySelector('[data-menu-mark="on"]')).toBeNull();
});
