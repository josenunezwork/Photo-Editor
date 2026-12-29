import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges, newestProjectChange, recordNewest } from '@/state/projectUndoStack';
import { followProjectPhotos } from './openPhotoFollowsProject';
import { findOwnWork, rememberOpenPhotoKeep, type OwnWork } from './openPhotoOwnWork';
import { recordProjectCollectionSave } from './projectCollectionSaveState';
import { getProjectDocumentLink, projectPhotoIsStale } from './projectDocumentLinkState';
import { clearProjectDocumentLinks, projectDocumentLink, recordProjectDocumentCommit, rememberProjectDocumentLink } from './projectDocumentLinkage';

const canvas = vi.hoisted(() => ({ revertToSaved: vi.fn(async () => {}), switchDocumentTab: vi.fn(async () => {}), holdsCanvasWork: vi.fn(() => false) }));
const crop = vi.hoisted(() => ({ isPutAway: false }));
vi.mock('@/ui/canvas/hooks/useCropPutAway', () => ({ cropIsPutAway: () => crop.isPutAway }));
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
let endStroke = () => {};
beforeEach(() => {
  store().setDocument(createBlankDocument(2, 1), { dirty: false });
  const document = store().document!;
  openedRevision = document.revision;
  const { ref } = show('opened', openedRevision);
  useDocumentTabsStore.setState({ tabs: [{ id: 'tab', kind: 'document', dirty: false, session: null }] as never, activeTabId: 'tab' });
  rememberProjectDocumentLink(document.id, projectDocumentLink('project', ref, openedRevision, 1));
  canvas.revertToSaved.mockClear();
  canvas.holdsCanvasWork.mockReturnValue(false);
  crop.isPutAway = false;
});
afterEach(() => {
  endStroke();
  clearProjectDocumentLinks();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  clearProjectChanges('project');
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
  expect(canvas.revertToSaved).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project', photoId: 'photo' }));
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

it('goes on to the version the project shows when a save lies under the Keep', async () => {
  edit('Saved');
  const saved = show('saved', store().document!.revision, ['opened']);
  recordProjectDocumentCommit(store().document!, saved.project, saved.ref);
  keep(['opened', 'saved']);
  const original = show('opened', openedRevision, ['saved', 'kept']);
  await undoneInProject();
  expect(behind(original)).toBe(true);
  expect(canvas.revertToSaved).toHaveBeenCalledOnce();
});

/** Saves the open photo to the project, which then shows a newer version of it. */
function saveThenMove(fidelity: 'editable' | 'flattened' = 'editable') {
  recordProjectCollectionSave(store().document!, { projectId: 'project', projectName: 'Shop', refId: 'photo', tileDocumentId: 'saved', fidelity, savedAt: 1 });
  return show('other', 7, ['saved']);
}

/** One way to be busy for each kind; a new kind does not compile until it is shown here to keep the photo. */
const BUSY: Record<OwnWork, () => ReturnType<typeof show>> = {
  unsavedChange: () => { const moved = saveThenMove(); edit('Mine'); return moved; },
  layerNotInProject: () => saveThenMove('flattened'),
  redoStep: () => { edit('First'); const saved = store().document!; edit('Second'); store().undo(); expect(store().document!.layers[0]!.name).toBe(saved.layers[0]!.name); return saveThenMove(); },
  openSetting: () => { const moved = saveThenMove(); endStroke = registerPendingRasterCommit(() => {}); return moved; },
  canvasWork: () => { canvas.holdsCanvasWork.mockReturnValue(true); return saveThenMove(); },
  cropPutAway: () => { crop.isPutAway = true; return saveThenMove(); },
};

it.each(Object.keys(BUSY) as OwnWork[])('leaves the photo as it is and behind its project: %s', async kind => {
  const moved = BUSY[kind]();
  const { document, history } = store();
  expect(findOwnWork({ tabId: 'tab', document: document!, project: moved.project, photo: moved.ref })).toBe(kind);
  await undoneInProject();
  expect(store().document).toBe(document);
  expect(store().history).toBe(history);
  expect(canvas.revertToSaved).not.toHaveBeenCalled();
  expect(behind(moved)).toBe(true);
});

it('keeps a Keep too while a tool is open on the photo', async () => {
  keep(['opened']);
  const kept = store().document;
  canvas.holdsCanvasWork.mockReturnValue(true);
  show('opened', openedRevision, ['kept']);
  await undoneInProject();
  expect(store().document).toBe(kept);
});

it('is no step of the project\u2019s Undo: the next one takes back what the person did there', async () => {
  useLibraryStore.setState({ hubProjectId: 'project' });
  canvas.revertToSaved.mockImplementationOnce(async () => { edit('Reverted'); });
  show('other', 7, ['opened']);
  const pressed = recordNewest({ projectId: 'project', createdAt: 1, field: 'picture', changes: [{ id: 'photo', before: 'opened', after: 'other' }] });
  await undoneInProject();
  expect(store().document!.layers[0]!.name).toBe('Reverted');
  expect(newestProjectChange('project', 1)).toBe(pressed);
  edit('Mine');
  expect(newestProjectChange('project', 1)?.cannot).toBe('edited');
});

it('lets go of the step the Keep\u2019s own edit made in the project\u2019s Undo', async () => {
  useLibraryStore.setState({ hubProjectId: 'project' });
  keep(['opened']);
  expect(newestProjectChange('project', 1)?.cannot).toBe('edited');
  show('opened', openedRevision, ['kept']);
  await undoneInProject();
  expect(newestProjectChange('project', 1)).toBeNull();
});
