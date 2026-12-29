// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { subscribeLibraryProjectRefresh, useLibraryStore } from '@/state/libraryStore';
import { automationProjectManagement } from '@/ui/automation/shared/automationProjectManagement';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { followProjectPhotos } from './openPhotoFollowsProject';
import { rememberOpenPhotoKeep } from './openPhotoOwnWork';
import { clearProjectDocumentLinks, projectDocumentLink, recordProjectDocumentCommit, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { PROJECT_LINKED_COPY } from './projectLinkedCopy';
import { ProjectEditorPhotoConflictNotice } from './projectPhotoConflictPlacement';

// Kept rule 1: only the person's own press may change the photo that is open.
const canvas = vi.hoisted(() => ({ revertToSaved: vi.fn(async () => {}), switchDocumentTab: vi.fn(async () => {}), holdsCanvasWork: () => false }));
vi.mock('@/ui/canvas/CanvasActionsContext', async actual => ({
  ...await actual<typeof import('@/ui/canvas/CanvasActionsContext')>(), peekPublishedCanvasActions: () => canvas,
}));

// A version comes back only while its stored picture can be read; these photos name pictures nobody stored.
vi.mock('@/lib/library/projectDocuments', async original => ({ ...await original<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentFittedComposite: async () => ({ pixels: { width: 2, height: 1, data: new Uint8Array(8) }, width: 2, height: 1 }) }));

// jsdom has no Web Locks. The automation looks for them once, as it loads, and writes to a project only under one.
vi.hoisted(() => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: async (_name: string, ...rest: unknown[]) => (rest.at(-1) as (lock: object) => unknown)({}) } });
});

const store = () => useEditorStore.getState();
const reload = { name: PROJECT_LINKED_COPY.reloadLatest };
let stopRefresh = () => {};

function shop(tile: string, revisionAtAdd: number, earlier: string): LibraryProject {
  const ref: LibraryDocumentRef = { id: 'photo', title: 'Shoe', width: 2, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd,
    versions: [{ id: 'earlier', tileDocumentId: earlier, savedAt: 1, estimatedBytes: 1, revisionAtSave: 0 }],
    source: { kind: 'snapshot', tileDocumentId: tile, fidelity: 'editable' } };
  return { id: 'project', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [ref] };
}

async function storeProject(project: LibraryProject) {
  await saveProject(project);
  useLibraryStore.setState({ projects: [project] });
  return project.documents[0]!;
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  canvas.revertToSaved.mockClear();
  store().setDocument(createBlankDocument(2, 1), { dirty: false });
  store().setHubOpen(false);
  useDocumentTabsStore.setState({ tabs: [{ id: 'tab', kind: 'document', dirty: false, session: null }] as never, activeTabId: 'tab' });
  useLibraryStore.setState({ hydrated: true });
  const { id, revision } = store().document!;
  rememberProjectDocumentLink(id, projectDocumentLink('project', await storeProject(shop('opened', revision, 'before')), revision, 1));
  stopRefresh = subscribeLibraryProjectRefresh();
  render(<ProjectEditorPhotoConflictNotice actions={canvas as unknown as CanvasActions} />);
});
afterEach(() => {
  stopRefresh();
  cleanup();
  clearProjectDocumentLinks();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [] });
  store().setDocument(null);
  vi.unstubAllGlobals();
});

/** Leaves a Keep as the newest step, which following would take back without a word. */
async function keep() {
  store().setLayerName(store().activeLayerId!, 'Kept look');
  const project = shop('kept', store().document!.revision, 'opened');
  const ref = await storeProject(project);
  recordProjectDocumentCommit(store().document!, project, ref);
  rememberOpenPhotoKeep(store().history.undoStack.at(-1) ?? null, ref);
}

const OTHERS: Record<string, () => Promise<void>> = {
  'restoreVersion of the automation': async () => {
    await automationProjectManagement('restore-version', { projectId: 'project', documentId: 'photo', versionId: 'earlier' }, null);
  },
  'a step in another window': async () => {
    const now = (await loadProjectStrict('project'))!, head = now.documents[0]!;
    await saveProject({ ...shop(head.versions![0]!.tileDocumentId, 0, 'kept'), updatedAt: now.updatedAt + 1 });
    const otherWindow = new BroadcastChannel(scopedResourceName(PROCESS_RESOURCE_NAMES.libraryChanges));
    otherWindow.postMessage({ kind: 'photo-head-changed', projectId: 'project', photoId: 'photo' });
    await vi.waitFor(() => expect(useLibraryStore.getState().projects[0]!.updatedAt).toBeGreaterThan(now.updatedAt));
    otherWindow.close();
  },
};

it.each(Object.keys(OTHERS).flatMap(who => [[who, 'unchanged'], [who, 'kept']] as const))('%s leaves the open photo alone and offers Reload Latest: %s', async (who, state) => {
  if (state === 'kept') await keep();
  const { document, history } = store();
  expect(screen.queryByRole('button', reload)).toBeNull();
  await OTHERS[who]!();
  await screen.findByRole('button', reload);
  // Whatever would follow by itself has had its turn.
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(screen.getByRole('button', reload)).toBeTruthy();
  expect(store().document).toBe(document);
  expect(store().history).toBe(history);
  expect(canvas.revertToSaved).not.toHaveBeenCalled();
});

it('hides the notice while the photo goes to the version the person just put in front, and shows it again when it could not', async () => {
  let finish = () => {};
  canvas.revertToSaved.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  await storeProject(shop('other', 7, 'opened'));
  const followed = followProjectPhotos('project', new Set(['photo']));
  await vi.waitFor(() => expect(canvas.revertToSaved).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(screen.queryByRole('button', reload)).toBeNull());
  finish();
  await followed;
  expect(await screen.findByRole('button', reload)).toBeTruthy();
});
