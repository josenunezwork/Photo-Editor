// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectDocumentLinks } from './projectDocumentLinkage';
import * as gridView from './projectGridViewState';
import { useProjectDocumentSelection } from './useProjectDocumentSelection';

const photo = (id: string): LibraryDocumentRef => ({ id, title: id, addedAt: 1, width: 4000, height: 3000, layerCount: 1, thumbnail: null,
  source: { kind: 'placeholder', reason: 'remote-pending' } });
const ports = { claim: () => true, release: () => {}, busy: () => false };
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); clearProjectDocumentLinks(); useEditorStore.setState({ document: null, dirty: false }); });

function showProject(id: string, documents: LibraryDocumentRef[]) {
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [{ id, name: 'Catalogue', createdAt: 1, updatedAt: 1, documents }], hubSection: 'projects',
    hubProjectId: id, cullRequest: null, projectAutomationProjectId: null });
}

function open(projectId: string, documents: LibraryDocumentRef[]) {
  return renderHook(() => useProjectDocumentSelection(projectId, documents, ports));
}

it('opens in browse mode when the saved Select mode has nothing selected', () => {
  const documents = [photo('a'), photo('b')];
  showProject('restore-empty', documents);
  gridView.writeProjectGridView('restore-empty', { selected: [], selectionMode: true });
  const { result } = open('restore-empty', documents);
  expect(result.current.enabled).toBe(false);
  expect([...result.current.ids]).toEqual([]);
});

it('opens in Select mode with a saved selection that still exists', () => {
  const documents = [photo('a'), photo('b')];
  showProject('restore-kept', documents);
  gridView.writeProjectGridView('restore-kept', { selected: ['b'], selectionMode: true });
  const { result } = open('restore-kept', documents);
  expect(result.current.enabled).toBe(true);
  expect([...result.current.ids]).toEqual(['b']);
});

it('opens in browse mode when every saved photo has left the project', () => {
  const documents = [photo('a')];
  showProject('restore-gone', documents);
  gridView.writeProjectGridView('restore-gone', { selected: ['removed'], selectionMode: true });
  const { result } = open('restore-gone', documents);
  expect(result.current.enabled).toBe(false);
  expect([...result.current.ids]).toEqual([]);
});

it('keeps Select mode and the selection on return from the editor, reading the saved view only on open', () => {
  const documents = [photo('a'), photo('b')];
  showProject('restore-return', documents);
  const reads = vi.spyOn(gridView, 'readProjectGridView');
  const first = open('restore-return', documents);
  expect(first.result.current.enabled).toBe(false);
  const readsOnOpen = reads.mock.calls.length;
  expect(readsOnOpen).toBeGreaterThan(0);
  act(() => first.result.current.toggleMode());
  act(() => first.result.current.toggle('a'));
  first.rerender();
  expect(reads.mock.calls.length).toBe(readsOnOpen);
  expect(first.result.current.enabled).toBe(true);
  // Opening a photo in the editor closes the project grid; coming back mounts it again.
  first.unmount();
  const back = open('restore-return', documents);
  expect(back.result.current.enabled).toBe(true);
  expect([...back.result.current.ids]).toEqual(['a']);
  expect(reads.mock.calls.length).toBe(readsOnOpen * 2);
});
