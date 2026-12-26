// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import * as sessionRecovery from '@/lib/platform/sessionRecovery';
import type { LibraryProject } from '@/lib/library/types';
import { createBlankDocument, type Document } from '@/model/Document';
import { EMPTY_SAVED_SELECTIONS, type SavedSelection } from '@/model/SavedSelection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { noteStoredVersion, recordProjectCollectionSave } from '@/ui/projects/projectCollectionSaveState';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';

// The capture of a Library version notes which named selections it holds. Until
// it has said so, the recovery checkpoint counts as their only copy: a Library
// save then covers a checkpoint only while the tab has no named selections;
// otherwise the checkpoint stays and keeps being written.

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function sessionTab(id: string, session: EditorDocumentSession): DocumentTabSession {
  return { ...createEmptyDocumentTab(id), kind: 'document', title: 'x', dirty: session.dirty, session };
}

const sky = (): readonly SavedSelection[] => Object.freeze([{ id: 'sel-1', name: 'Sky', width: 8, height: 8,
  bounds: { x: 0, y: 0, w: 8, h: 8 }, feather: 0, encoding: 'raw8', data: new Uint8Array(64).fill(255) } as unknown as SavedSelection]);

const writeCheckpoint = (document: Document, savedSelections: readonly SavedSelection[]) => sessionRecovery.saveTiledRecoverySession({
  document, savedSelections,
  readLayerPixels: () => ({ width: 8, height: 8, data: new Uint8Array(8 * 8 * 4) }),
  readMaskPixels: () => null, tabId: 'source', viewport: { zoom: 1, panX: 0, panY: 0 },
});

function openLibraryTab(document: Document, savedSelections: readonly SavedSelection[]) {
  useEditorStore.getState().setDocument(document, { dirty: true });
  useEditorStore.setState({ savedSelections: { [document.id]: savedSelections } } as never);
  useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1,
    documents: [{ id: 'photo', title: 'Photo', width: 8, height: 8, layerCount: 1, addedAt: 1, thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'tile', fidelity: 'editable' } }] } as unknown as LibraryProject;
  useLibraryStore.setState({ projects: [project] });
  const ports = { activeDocumentTabIdRef: { current: 'source' },
    documentTabsRef: { get current() { return useDocumentTabsStore.getState().tabs; } } } as unknown as DocumentLifecyclePorts;
  renderHook(() => useDocumentLifecycle(ports));
}

const librarySaveLands = async (document: Document) => {
  recordProjectCollectionSave(document, { projectId: 'p', projectName: 'P', refId: 'photo', tileDocumentId: 'tile', fidelity: 'editable', savedAt: 2 });
  await new Promise((r) => setTimeout(r, 200));
};

const storedSelectionNames = async () => {
  const stored = await sessionRecovery.loadRecoverySession('source');
  return stored && sessionRecovery.isTiledRecoverySession(stored) ? stored.savedSelections?.map((s) => s.name) ?? [] : 'deleted';
};

it('a Library save does not delete the only recovery copy of a named selection', async () => {
  const document = createBlankDocument(8, 8, 'Photo');
  const entries = sky();
  openLibraryTab(document, entries);
  await expect(writeCheckpoint(document, entries)).resolves.toMatchObject({ status: 'saved' });

  await librarySaveLands(document);
  await writeCheckpoint(document, entries); // the departure write

  await expect(storedSelectionNames()).resolves.toEqual(['Sky']);
});

it('a named selection saved while the Library save is in flight is still written at departure', async () => {
  const document = createBlankDocument(8, 8, 'Photo');
  openLibraryTab(document, EMPTY_SAVED_SELECTIONS);
  await expect(writeCheckpoint(document, EMPTY_SAVED_SELECTIONS)).resolves.toMatchObject({ status: 'saved' });

  // Saved during the Library capture: the Document object is unchanged, so the receipt still lands on it.
  const entries = sky();
  useEditorStore.setState({ savedSelections: { [document.id]: entries } } as never);
  await librarySaveLands(document);
  await expect(writeCheckpoint(document, entries)).resolves.toMatchObject({ status: 'saved' });

  await expect(storedSelectionNames()).resolves.toEqual(['Sky']);
});

it('a Library save that holds the named selections clears the checkpoint, until another one is saved', async () => {
  const document = createBlankDocument(8, 8, 'Photo');
  const entries = sky();
  openLibraryTab(document, entries);
  await expect(writeCheckpoint(document, entries)).resolves.toMatchObject({ status: 'saved' });

  noteStoredVersion(document, { savedSelections: entries });
  await librarySaveLands(document);
  await expect(writeCheckpoint(document, entries)).resolves.toMatchObject({ status: 'unchanged' });
  await expect(storedSelectionNames()).resolves.toBe('deleted');

  await expect(writeCheckpoint(document, [...entries, { ...entries[0]!, id: 'sel-2', name: 'Sea' }])).resolves.toMatchObject({ status: 'saved' });
  await expect(storedSelectionNames()).resolves.toEqual(['Sky', 'Sea']);
});

it('with no named selections a Library save still clears the checkpoint and skips the departure write', async () => {
  const document = createBlankDocument(8, 8, 'Photo');
  openLibraryTab(document, EMPTY_SAVED_SELECTIONS);
  await expect(writeCheckpoint(document, EMPTY_SAVED_SELECTIONS)).resolves.toMatchObject({ status: 'saved' });

  await librarySaveLands(document);
  await expect(writeCheckpoint(document, EMPTY_SAVED_SELECTIONS)).resolves.toMatchObject({ status: 'unchanged', writtenTiles: 0 });

  await expect(sessionRecovery.loadRecoverySession('source')).resolves.toBeNull();
});
