import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { followProjectPhotos, rememberOpenPhotoKeep } from './openPhotoFollowsProject';
import { recordProjectCollectionSave } from './projectCollectionSaveState';
import { getProjectDocumentLink, projectPhotoIsStale } from './projectDocumentLinkState';
import { clearProjectDocumentLinks, projectDocumentLink, recordProjectDocumentCommit, rememberProjectDocumentLink } from './projectDocumentLinkage';

const canvas = vi.hoisted(() => ({ revertToSaved: vi.fn(async () => {}), switchDocumentTab: vi.fn(async () => {}) }));
vi.mock('@/ui/canvas/CanvasActionsContext', async actual => ({
  ...await actual<typeof import('@/ui/canvas/CanvasActionsContext')>(), peekPublishedCanvasActions: () => canvas,
}));

const store = () => useEditorStore.getState();
const version = (tileDocumentId: string) => ({ id: 'version-' + tileDocumentId, tileDocumentId, savedAt: 1, estimatedBytes: 1, revisionAtSave: 0 });

/** The project puts `tile` in front; the versions it replaced stay in the photo. */
function show(tile: string, revisionAtAdd: number, versions: readonly string[] = []) {
  const ref = { id: 'photo', title: 'Shoe', width: 2, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd,
    versions: versions.map(version), source: { kind: 'snapshot', tileDocumentId: tile, fidelity: 'editable' } } as unknown as LibraryDocumentRef;
  const project = { id: 'project', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [ref] } as unknown as LibraryProject;
  useLibraryStore.setState({ projects: [project] });
  return { project, ref };
}
const edit = (name: string) => store().setLayerName(store().activeLayerId!, name);
const undoneInProject = () => followProjectPhotos('project', new Set(['photo']));
const behind = ({ project, ref }: ReturnType<typeof show>) => projectPhotoIsStale(store().document, project, ref);

/** Keep on the open photo: its step, and the version the project now shows. */
function keep(versions: readonly string[]) {
  edit('Kept look');
  const kept = show('kept', store().document!.revision, versions);
  recordProjectDocumentCommit(store().document!, kept.project, kept.ref);
  rememberOpenPhotoKeep(store().history.undoStack.at(-1) ?? null, kept.ref);
}

let openedRevision = 0;
beforeEach(() => {
  store().setDocument(createBlankDocument(2, 1), { dirty: false });
  const document = store().document!;
  openedRevision = document.revision;
  const { ref } = show('opened', openedRevision);
  useDocumentTabsStore.setState({ tabs: [{ id: 'tab', kind: 'document', dirty: false, session: null }] as never, activeTabId: 'tab' });
  rememberProjectDocumentLink(document.id, projectDocumentLink('project', ref, openedRevision, 1));
  canvas.revertToSaved.mockClear();
});
afterEach(() => {
  clearProjectDocumentLinks();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [] });
  store().setDocument(null);
});

it('never touches changes that are only in the tab, nor steps taken back there', async () => {
  edit('Mine');
  const mine = store().document;
  const moved = show('other', 7, ['opened']);
  await undoneInProject();
  expect(store().document).toBe(mine);
  store().undo();
  await undoneInProject();
  expect(store().history.redoStack).toHaveLength(1);
  expect(canvas.revertToSaved).not.toHaveBeenCalled();
  expect(behind(moved)).toBe(true);
});

it('brings an unchanged copy to the version the project shows', async () => {
  show('other', 7, ['opened']);
  await undoneInProject();
  expect(canvas.revertToSaved).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project', photoId: 'photo', quiet: true }));
});

it('takes back the Keep in the tab, so the photo can be kept again', async () => {
  const opened = store().document;
  keep(['opened']);
  const back = show('opened', openedRevision, ['kept']);
  expect(behind(back)).toBe(true);
  await undoneInProject();
  expect(store().document!.layers[0]!.name).toBe(opened!.layers[0]!.name);
  expect(behind(back)).toBe(false);
  expect(canvas.revertToSaved).not.toHaveBeenCalled();
});

it('gives back the unsaved changes a Keep was put on, still unsaved, and they can be kept again', async () => {
  edit('Mine');
  keep(['opened']);
  const back = show('opened', openedRevision, ['kept']);
  await undoneInProject();
  expect(store().document!.layers[0]!.name).toBe('Mine');
  expect(store().dirty).toBe(true);
  expect(behind(back)).toBe(false);
  expect(getProjectDocumentLink(store().document!.id)?.head?.tileDocumentId).toBe('opened');
  expect(canvas.revertToSaved).not.toHaveBeenCalled();
});

it('leaves a photo changed after the Keep as it is', async () => {
  keep(['opened']);
  edit('Later');
  const later = store().document;
  const back = show('opened', openedRevision, ['kept']);
  await undoneInProject();
  expect(store().document).toBe(later);
  expect(canvas.revertToSaved).not.toHaveBeenCalled();
  expect(behind(back)).toBe(true);
});

it('follows from a saved copy only while the project still holds that version', async () => {
  edit('Saved');
  recordProjectCollectionSave(store().document!, { projectId: 'project', projectName: 'Shop', refId: 'photo', tileDocumentId: 'saved', fidelity: 'editable', savedAt: 1 });
  show('other', 7);
  await undoneInProject();
  expect(canvas.revertToSaved).not.toHaveBeenCalled();
  show('other', 7, ['saved']);
  await undoneInProject();
  expect(canvas.revertToSaved).toHaveBeenCalledOnce();
});
