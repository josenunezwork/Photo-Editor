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
