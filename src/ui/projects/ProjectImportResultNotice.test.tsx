// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { ProjectImportResultNotice } from './ProjectImportResultNotice';
import { projectImportResult } from './projectImportResult';
import type { ProjectImportResults } from './useProjectImportResults';

afterEach(cleanup);
const photo = (id: string): LibraryDocumentRef => ({ id, title: id, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: id } });
const hold = (...ids: string[]) => act(() => useLibraryStore.setState({ projects: [{ id: 'p', name: 'Shelf', createdAt: 1, updatedAt: 1, documents: ids.map(photo) }] }));

it('counts the photos of the import that the project holds now, through Undo and Redo', () => {
  const sources = ['a', 'b', 'c'].map(name => ({ file: new File(['x'], name) }));
  const report = (stopped: boolean) => projectImportResult(1, { projectId: 'p', projectCreatedAt: 1, projectName: { text: 'Shelf', truncated: false }, route: 'files' } as never,
    { kind: 'returned', summary: { added: 2, skipped: [], total: stopped ? 3 : 2, stopped }, sources: stopped ? sources : sources.slice(0, 2), scanLimitReached: false, written: [{ id: 'a' }, { id: 'b' }] });
  const bar = (stopped: boolean) => <ProjectImportResultNotice workflow={{ reports: [report(stopped)], review: null, dismiss: vi.fn() } as unknown as ProjectImportResults} />;
  hold('old', 'a', 'b');
  const { container, rerender } = render(bar(true));
  expect(container.textContent).toContain('Added 2 photos');
  hold('old');
  expect(container.textContent).not.toContain('Added 2');
  expect(container.textContent).toContain('1 not added');
  hold('old', 'a', 'b');
  expect(container.textContent).toContain('Added 2 photos');
  hold('old');
  rerender(bar(false));
  expect(container.textContent).toBe('');
});
