// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { selectProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useProjectDocumentSelection } from './useProjectDocumentSelection';

const photo = (id: string): LibraryDocumentRef => ({ id, title: id, addedAt: 1, width: 4000, height: 3000, layerCount: 1, thumbnail: null, source: { kind: 'placeholder', reason: 'remote-pending' } });
afterEach(() => { cleanup(); localStorage.clear(); });

it('selects reviewed photos in the mounted grid, ignores other projects and excludes removed photos', () => {
  const documents = [photo('first'), photo('second')];
  const { result, unmount } = renderHook(() => useProjectDocumentSelection('project', documents,
    { claim: vi.fn(() => true), release: vi.fn(), busy: () => false }));
  act(() => selectProjectReviewPhotos('other', ['first']));
  expect([...result.current.ids]).toEqual([]);
  act(() => selectProjectReviewPhotos('project', ['first', 'second', 'removed']));
  expect([...result.current.ids]).toEqual(['first', 'second']);
  expect(result.current.enabled).toBe(true);
  unmount();
  const reopened = renderHook(() => useProjectDocumentSelection('project', documents,
    { claim: vi.fn(() => true), release: vi.fn(), busy: () => false }));
  expect([...reopened.result.current.ids]).toEqual(['first', 'second']);
});

it('rates a 1,000-photo selection in one store write and undoes it in one more', async () => {
  const { useLibraryStore } = await import('@/state/libraryStore');
  const { useEditorStore } = await import('@/state/editorStore');
  const { markedProject, unmarkedProject } = await import('@/lib/library/projectReviewMarks');
  const documents = Array.from({ length: 1000 }, (_, index) => ({ ...photo(`p${index}`), ...(index < 10 ? { rating: 2 } : {}) }));
  const project = { id: 'project', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents };
  const setDocumentRating = vi.fn();
  const setDocumentsMark = vi.fn(async (_projectId: string, ids: readonly string[], mark: Parameters<typeof markedProject>[2]) => {
    const current = useLibraryStore.getState().projects[0]!;
    const marked = markedProject(current, ids, mark)!;
    useLibraryStore.setState({ projects: [marked.project] });
    return { result: { status: 'changed' as const, project: marked.project }, receipt: marked.receipt };
  });
  const undoDocumentsMark = vi.fn(async (receipt: Parameters<typeof unmarkedProject>[1]) => {
    const restored = unmarkedProject(useLibraryStore.getState().projects[0]!, receipt)!;
    useLibraryStore.setState({ projects: [restored] });
    return { status: 'changed' as const, project: restored };
  });
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: 'project', cullRequest: null,
    projectAutomationProjectId: null, setDocumentRating, setDocumentsMark, undoDocumentsMark });
  const { result } = renderHook(() => useProjectDocumentSelection('project', documents,
    { claim: () => true, release: () => {}, busy: () => false }));

  act(() => result.current.run({ kind: 'rating', value: 5 }, documents));
  await vi.waitFor(() => expect(result.current.result).not.toBeNull());
  expect(setDocumentsMark).toHaveBeenCalledTimes(1);
  expect(setDocumentRating).not.toHaveBeenCalled();
  expect(result.current.result!.outcomes.every(outcome => outcome.status === 'changed')).toBe(true);
  expect(useLibraryStore.getState().projects[0]!.documents.every(ref => ref.rating === 5)).toBe(true);

  await act(async () => { await result.current.undoMarks(); });
  expect(undoDocumentsMark).toHaveBeenCalledTimes(1);
  const after = useLibraryStore.getState().projects[0]!.documents;
  expect(after.slice(0, 10).every(ref => ref.rating === 2)).toBe(true);
  expect(after.slice(10).every(ref => ref.rating === undefined)).toBe(true);
  expect(result.current.result).toBeNull();
  expect(result.current.markReceipt).toBeNull();
  expect(result.current.markNotice).toBeTruthy();
});
