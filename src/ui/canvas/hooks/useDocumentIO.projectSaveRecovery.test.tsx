// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { loadProject, mutateProjectTileReferences, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import * as sessionRecovery from '@/lib/platform/sessionRecovery';
import { createBlankDocument, type Document } from '@/model/Document';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { recoveryProjectLinkCopy } from '@/ui/canvas/recoveryProjectLink';
import { recoveryCopyNewerThanSave, resolveRecoveryCopiesNewerThanSave } from '@/ui/canvas/recoverySessionNewer';
import {
  clearProjectDocumentLinks, getProjectDocumentLink, projectDocumentLink, recordProjectDocumentCommit, rememberProjectDocumentLink,
} from '@/ui/projects/projectDocumentLinkage';
import { noteStoredVersion } from '@/ui/projects/projectCollectionSaveState';
import { saveCurrentDocument } from '@/ui/projects/saveLinkedProjectDocument';
import { photoWhileOpen } from '@/ui/projects/savePhotoWhileOpen';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';

// Every project save path against the real Library database and the real recovery records. The save is the only thing
// that may retire a copy, so each case reads what is stored, never what a mock was told.

const SIZE = 8;
const thumbnail = 'data:image/png;base64,YQ==';
const editor = useEditorStore.getState();
const library = useLibraryStore.getState();
const tabsBefore = useDocumentTabsStore.getState();
let project: LibraryProject;
let actions: CanvasActions & { captureLibrarySnapshot: ReturnType<typeof vi.fn> };
let nextTile = 0;

const photo = (id: string): LibraryDocumentRef => ({
  id, title: `${id}.jpg`, width: SIZE, height: SIZE, layerCount: 1, addedAt: 1, revisionAtAdd: 0, thumbnail,
  source: { kind: 'snapshot', tileDocumentId: `${id}-imported`, fidelity: 'editable' },
});

const writeCopy = (tabId: string, document: Document, pixels: () => Uint8Array | Promise<Uint8Array> = () => new Uint8Array(SIZE * SIZE * 4)) =>
  sessionRecovery.saveTiledRecoverySession({
    document, savedSelections: EMPTY_SAVED_SELECTIONS,
    readLayerPixels: async () => ({ width: SIZE, height: SIZE, data: await pixels() }),
    readMaskPixels: () => null, tabId, viewport: { zoom: 1, panX: 0, panY: 0 },
    projectLink: recoveryProjectLinkCopy(getProjectDocumentLink(document.id)),
  });

const storedCopy = async (tabId: string) => {
  const stored = await sessionRecovery.loadRecoverySession(tabId);
  return stored && sessionRecovery.isTiledRecoverySession(stored) ? stored : null;
};

/** The line Review Recovery Copies would show for this tab's copy, or null with no copy to offer. */
const saysNewerThanSave = async (tabId: string) => {
  const stored = await storedCopy(tabId);
  if (!stored) return null;
  await resolveRecoveryCopiesNewerThanSave([stored], loadProject);
  return recoveryCopyNewerThanSave(stored);
};

function documentTab(id: string, document: Document, dirty = true): DocumentTabSession {
  useEditorStore.getState().setDocument(document, { dirty });
  return { ...createEmptyDocumentTab(id), kind: 'document', title: document.name, dirty, session: useEditorStore.getState().captureDocumentSession() };
}

/** Opens `refId` in the live tab with one edit after opening, as a person's edited project photo. */
async function openEditedPhoto(tabId: string, refId: string): Promise<{ ref: LibraryDocumentRef; edited: Document }> {
  const ref = project.documents.find(item => item.id === refId)!;
  const opened = createBlankDocument(SIZE, SIZE, ref.title);
  useEditorStore.getState().setDocument(opened, { dirty: false });
  rememberProjectDocumentLink(opened.id, projectDocumentLink(project.id, ref, opened.revision, project.createdAt));
  const edited = { ...opened, revision: opened.revision + 1 };
  useDocumentTabsStore.getState().publish([documentTab(tabId, edited)], tabId);
  await expect(writeCopy(tabId, edited)).resolves.toMatchObject({ status: 'saved' });
  await expect(storedCopy(tabId)).resolves.not.toBeNull();
  return { ref, edited };
}

function mountLifecycle(): void {
  renderHook(() => useDocumentLifecycle({
    activeDocumentTabIdRef: { get current() { return useDocumentTabsStore.getState().activeTabId ?? ''; } },
    documentTabsRef: { get current() { return useDocumentTabsStore.getState().tabs; } },
  } as unknown as DocumentLifecyclePorts));
}

const settle = () => new Promise(resolve => setTimeout(resolve, 200));

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  clearProjectDocumentLinks();
  project = { id: 'project', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [photo('one'), photo('two')] };
  await saveProject(project);
  useLibraryStore.setState({ projects: [project], hydrated: true });
  useEditorStore.setState({ hubOpen: false });
  actions = {
    snapshotComposite: vi.fn(async () => ({ dataUrl: thumbnail })),
    captureLibrarySnapshot: vi.fn(async () => ({ tileDocumentId: `saved-${(nextTile += 1).toString()}`, fidelity: 'editable' as const, estimatedBytes: 16 })),
    showToast: vi.fn(),
    saveProject: vi.fn(),
    capturePhotoAtSave: (taken: Document) => photoWhileOpen(taken, actions),
  } as unknown as typeof actions;
  mountLifecycle();
});
afterEach(() => {
  cleanup();
  useEditorStore.setState(editor, true);
  useLibraryStore.setState(library, true);
  useDocumentTabsStore.setState(tabsBefore, true);
  clearProjectDocumentLinks();
  vi.unstubAllGlobals();
});

describe('a project save retires the recovery copy it made redundant', () => {
  it('saved from Ask (Save, Save & Next Photo), which publishes the commit before the Library cache', async () => {
    const { ref, edited } = await openEditedPhoto('tab-ask', 'one');

    await saveProjectEdit(project.id, ref, edited, actions);
    await settle();

    await expect(storedCopy('tab-ask')).resolves.toBeNull();
    // The tab stays dirty after a project save, so the next autosave asks again and must not write the copy back.
    await expect(writeCopy('tab-ask', edited)).resolves.toMatchObject({ status: 'unchanged', writtenTiles: 0 });
    await expect(storedCopy('tab-ask')).resolves.toBeNull();
  });

  it('and stays retired once the next photo is open in its own tab', async () => {
    const { ref, edited } = await openEditedPhoto('tab-one', 'one');
    const saved = documentTab('tab-one', edited);

    await saveProjectEdit(project.id, ref, edited, actions);
    const next = createBlankDocument(SIZE, SIZE, 'two.jpg');
    useDocumentTabsStore.getState().publish([saved, documentTab('tab-two', next, false)], 'tab-two');
    rememberProjectDocumentLink(next.id, projectDocumentLink(project.id, project.documents[1]!, next.revision, project.createdAt));
    await settle();

    await expect(writeCopy('tab-one', edited)).resolves.toMatchObject({ status: 'unchanged' });
    await expect(storedCopy('tab-one')).resolves.toBeNull();
  });

  it('saved with Cmd+S', async () => {
    await openEditedPhoto('tab-key', 'one');
    await expect(saveCurrentDocument(actions as never)).resolves.toBe(true);
    await settle();
    await expect(storedCopy('tab-key')).resolves.toBeNull();
  });

  it('saved by a caller that shows the project later (a method Keep)', async () => {
    const { ref, edited } = await openEditedPhoto('tab-method', 'one');
    const result = await mutateProjectTileReferences(project.id, fresh => ({ ...fresh, updatedAt: 2, documents: fresh.documents.map(item => item.id === ref.id
      ? { ...item, revisionAtAdd: edited.revision, source: { kind: 'snapshot' as const, tileDocumentId: 'method-kept', fidelity: 'editable' as const } } : item) }), 'version-eviction');
    if (result.status !== 'changed') throw new Error('The project was not written.');
    recordProjectDocumentCommit(edited, result.project, result.project.documents[0]!);
    await settle();
    // The Library this window shows has not caught up, so the save is not yet proven here.
    await expect(storedCopy('tab-method')).resolves.not.toBeNull();

    useLibraryStore.setState({ projects: [result.project] });
    await settle();
    await expect(storedCopy('tab-method')).resolves.toBeNull();
  });
});

describe('a project save that did not hold the edits keeps the copy', () => {
  it('when the snapshot cannot be written', async () => {
    const { ref, edited } = await openEditedPhoto('tab-full', 'one');
    actions.captureLibrarySnapshot.mockRejectedValueOnce(new Error('Storage is full.'));

    await expect(saveProjectEdit(project.id, ref, edited, actions)).rejects.toThrow('Storage is full.');
    // A later, unrelated Library refresh must not read as proof of the save that failed.
    useLibraryStore.setState(state => ({ projects: [...state.projects] }));
    await settle();

    expect((await storedCopy('tab-full'))?.document.id).toBe(edited.id);
  });

  it('when another window moved the photo and the save is refused', async () => {
    const { ref, edited } = await openEditedPhoto('tab-stale', 'one');
    await mutateProjectTileReferences(project.id, fresh => ({ ...fresh, updatedAt: 2, documents: fresh.documents.map(item => item.id === ref.id
      ? { ...item, source: { kind: 'snapshot' as const, tileDocumentId: 'peer-head', fidelity: 'editable' as const } } : item) }), 'version-eviction');

    await expect(saveProjectEdit(project.id, ref, edited, actions)).rejects.toThrow();
    await settle();

    expect((await storedCopy('tab-stale'))?.document.id).toBe(edited.id);
  });

  it('when only a flattened version was saved, which drops the layers', async () => {
    const { ref, edited } = await openEditedPhoto('tab-flat', 'one');
    actions.captureLibrarySnapshot.mockResolvedValueOnce({ tileDocumentId: 'flat', fidelity: 'flattened', estimatedBytes: 16 });

    await saveProjectEdit(project.id, ref, edited, actions, 'flattened');
    await settle();

    await expect(storedCopy('tab-flat')).resolves.not.toBeNull();
  });

  it('when an edit lands before the copy is removed', async () => {
    const { ref, edited } = await openEditedPhoto('tab-late', 'one');

    await saveProjectEdit(project.id, ref, edited, actions);
    // The delete is queued behind storage; the person paints again first and that edit is checkpointed.
    const later = { ...edited, revision: edited.revision + 1 };
    useDocumentTabsStore.getState().publish([documentTab('tab-late', later)], 'tab-late');
    await writeCopy('tab-late', later);
    await settle();

    expect((await storedCopy('tab-late'))?.document.revision).toBe(later.revision);
    await expect(saysNewerThanSave('tab-late')).resolves.toBe(true);
  });
});

describe('a Library change that does not save what the tab shows keeps the copy', () => {
  const showRow = (change: (ref: LibraryDocumentRef) => LibraryDocumentRef) => {
    useLibraryStore.setState(state => ({ projects: state.projects.map(item => ({ ...item, updatedAt: item.updatedAt + 1,
      documents: item.documents.map(ref => ref.id === 'one' ? change(ref) : ref) })) }));
  };
  const headAt = (tileDocumentId: string) => (ref: LibraryDocumentRef): LibraryDocumentRef =>
    ({ ...ref, source: { kind: 'snapshot', tileDocumentId, fidelity: 'editable' } });
  const commitAt = (document: Document, tileDocumentId: string) => {
    const next = { ...project, documents: project.documents.map(ref => ref.id === 'one' ? headAt(tileDocumentId)(ref) : ref) };
    recordProjectDocumentCommit(document, next, next.documents[0]!);
  };
  /** The person edits again and that edit reaches the stored copy. */
  const editAgain = async (tabId: string, from: Document) => {
    const later = { ...from, revision: from.revision + 1 };
    useDocumentTabsStore.getState().publish([documentTab(tabId, later)], tabId);
    await expect(writeCopy(tabId, later)).resolves.toMatchObject({ status: 'saved' });
    return later;
  };

  it('when the row of an older save arrives after a newer edit', async () => {
    const { edited } = await openEditedPhoto('tab-older', 'one');
    commitAt(edited, 'older-save');
    const later = await editAgain('tab-older', edited);

    showRow(headAt('older-save'));
    await settle();

    expect((await storedCopy('tab-older'))?.document.revision).toBe(later.revision);
  });

  it('when the tab is edited between the row change and the delete', async () => {
    const { edited } = await openEditedPhoto('tab-gap', 'one');
    commitAt(edited, 'saved');
    showRow(headAt('saved'));
    // No await since the row change: the delete is queued and must look again.
    useEditorStore.getState().setDocument({ ...edited, revision: edited.revision + 1 }, { dirty: true });
    await settle();

    await expect(storedCopy('tab-gap')).resolves.not.toBeNull();
  });

  it('when the photo goes back to an earlier saved version the tab has moved past', async () => {
    const { ref, edited } = await openEditedPhoto('tab-undo', 'one');
    const first = await saveProjectEdit(project.id, ref, edited, actions);
    await settle();
    const second = { ...edited, revision: edited.revision + 1 };
    useDocumentTabsStore.getState().publish([documentTab('tab-undo', second)], 'tab-undo');
    await saveProjectEdit(project.id, first, second, actions);
    await settle();
    const later = await editAgain('tab-undo', second);

    showRow(() => first);
    await settle();

    expect((await storedCopy('tab-undo'))?.document.revision).toBe(later.revision);
  });

  it('when the photo is rated, renamed or given a new thumbnail', async () => {
    const { ref, edited } = await openEditedPhoto('tab-meta', 'one');
    await saveProjectEdit(project.id, ref, edited, actions);
    await settle();
    const later = await editAgain('tab-meta', edited);

    showRow(row => ({ ...row, rating: 4, title: 'Renamed.jpg', thumbnail: 'data:image/png;base64,Yg==' }));
    await settle();

    expect((await storedCopy('tab-meta'))?.document.revision).toBe(later.revision);
  });

  it('when another tab saves the same photo a restored tab holds other edits of', async () => {
    // Same document id and revision on purpose: only the exact document may tell the two tabs apart.
    const { ref, edited } = await openEditedPhoto('tab-saver', 'one');
    const restored = { ...edited, name: 'Restored edits' };
    const restoredTab = documentTab('tab-restored', restored);
    await expect(writeCopy('tab-restored', restored)).resolves.toMatchObject({ status: 'saved' });
    useDocumentTabsStore.getState().publish([restoredTab, documentTab('tab-saver', edited)], 'tab-saver');

    await saveProjectEdit(project.id, ref, edited, actions);
    showRow(row => ({ ...row, rating: 4 }));
    await settle();

    await expect(storedCopy('tab-saver')).resolves.toBeNull();
    expect((await storedCopy('tab-restored'))?.document.name).toBe('Restored edits');
  });

  it('while the tab has named selections the version is not known to hold', async () => {
    const { edited } = await openEditedPhoto('tab-names', 'one');
    useEditorStore.setState({ savedSelections: { [edited.id]: [{ id: 'named', name: 'Handle' }] as never } });
    commitAt(edited, 'saved');
    showRow(headAt('saved'));
    await settle();

    await expect(storedCopy('tab-names')).resolves.not.toBeNull();
  });

  it('while a 16-bit photo has only a version of 8 bits', async () => {
    const { edited } = await openEditedPhoto('tab-deep', 'one');
    const deep = { ...edited, revision: edited.revision + 1, bitDepth: 16 as const };
    useDocumentTabsStore.getState().publish([documentTab('tab-deep', deep)], 'tab-deep');
    commitAt(deep, 'in-8-bits');
    showRow(headAt('in-8-bits'));
    await settle();
    await expect(storedCopy('tab-deep')).resolves.not.toBeNull();

    noteStoredVersion(deep, { leftMaskOut: false, storedDepth: 16 });
    commitAt(deep, 'in-16-bits');
    showRow(headAt('in-16-bits'));
    await expect(writeCopy('tab-deep', deep)).resolves.toMatchObject({ status: 'unchanged' });
    await expect(storedCopy('tab-deep')).resolves.toBeNull();
  });

  it('when the saved version lacks a mask and a later whole capture was never saved', async () => {
    const { edited } = await openEditedPhoto('tab-mask', 'one');
    noteStoredVersion(edited, { leftMaskOut: true });
    commitAt(edited, 'without-mask');
    showRow(headAt('without-mask'));
    // Save Version read the mask this time, but its row was refused: the project still holds the version without it.
    noteStoredVersion(edited, { leftMaskOut: false });
    showRow(row => ({ ...row, rating: 4 }));
    await settle();

    await expect(storedCopy('tab-mask')).resolves.not.toBeNull();
  });
});

describe('a copy being written while the save lands', () => {
  it('is retired when it holds the saved document', async () => {
    const { ref, edited } = await openEditedPhoto('tab-race', 'one');
    // A new project link makes the stored copy out of date, so this write reads pixels and is still open when the save lands.
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    rememberProjectDocumentLink(edited.id, { ...getProjectDocumentLink(edited.id)!, projectName: 'Shop 2' }, false);
    const writing = writeCopy('tab-race', edited, async () => { await held; return new Uint8Array(SIZE * SIZE * 4).fill(9); });

    await saveProjectEdit(project.id, ref, edited, actions);
    release();
    await expect(writing).resolves.toMatchObject({ status: 'saved' });
    await settle();

    await expect(storedCopy('tab-race')).resolves.toBeNull();
  });
});

it('does not count the save for the tab the next photo is still opening in', async () => {
  const { ref, edited } = await openEditedPhoto('tab-left', 'one');
  await saveProjectEdit(project.id, ref, edited, actions);
  // The new tab is active before its photo is decoded; the editor holds the saved one until then.
  useDocumentTabsStore.getState().publish([documentTab('tab-left', edited), createEmptyDocumentTab('tab-opening')], 'tab-opening');
  useLibraryStore.setState(state => ({ projects: [...state.projects] }));
  await settle();

  expect(sessionRecovery.hasRecoverySavepoint('tab-left', edited)).toBe(true);
  expect(sessionRecovery.hasRecoverySavepoint('tab-opening', edited)).toBe(false);
  await expect(storedCopy('tab-left')).resolves.toBeNull();
});

it('never touches the copy of another tab', async () => {
  const other = createBlankDocument(SIZE, SIZE, 'Other work');
  await expect(writeCopy('tab-other', other)).resolves.toMatchObject({ status: 'saved' });
  const { ref, edited } = await openEditedPhoto('tab-mine', 'one');
  const mine = documentTab('tab-mine', edited);
  useDocumentTabsStore.getState().publish([documentTab('tab-other', other), mine], 'tab-mine');
  useEditorStore.getState().setDocument(edited, { dirty: true });

  await saveProjectEdit(project.id, ref, edited, actions);
  await settle();

  await expect(storedCopy('tab-mine')).resolves.toBeNull();
  expect((await storedCopy('tab-other'))?.document.id).toBe(other.id);
});
