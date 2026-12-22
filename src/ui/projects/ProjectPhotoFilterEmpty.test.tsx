// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { ProjectPhotoFilterEmpty } from './ProjectPhotoFilterEmpty';
import { PROJECT_PHOTO_QUERY_COPY as COPY } from './projectPhotoQueryCopy';
import { EMPTY_PROJECT_PHOTO_QUERY, searchProjectPhotos, type ProjectPhotoQuery } from './projectPhotoQueryModel';

afterEach(cleanup);
const documents = ['chair red', 'red chair 2', 'table'].map((title): LibraryDocumentRef => ({
  id: title, title, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: title },
}));
const show = (query: Partial<ProjectPhotoQuery>, message?: string) => {
  const handlers = { onChange: vi.fn(), onShowHidden: vi.fn(), onClear: vi.fn() };
  render(<ProjectPhotoFilterEmpty count={other => searchProjectPhotos(documents, other).length} message={message} photosOnly
    query={{ ...EMPTY_PROJECT_PHOTO_QUERY, ...query }} {...handlers} />);
  return handlers;
};
const buttons = () => screen.getAllByRole('button').map(button => button.textContent);

it('says how many photos several filters together hide from a name search, and shows them', () => {
  const { onChange, onShowHidden, onClear } = show({ title: 'chair', flag: 'pick', rating: 4 });
  expect(screen.getByText('2 photos match “chair” without the filters.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Show All 2' }));
  expect(onShowHidden).toHaveBeenCalledOnce();
  expect(onChange).not.toHaveBeenCalled();
  expect(onClear).not.toHaveBeenCalled();
});

it('offers one way back, not two, when a single filter hides everything the name finds', () => {
  const { onChange } = show({ title: 'chair', flag: 'pick' });
  expect(buttons()).toEqual([COPY.clearOne(COPY.picks), COPY.clear]);
  fireEvent.click(screen.getByRole('button', { name: COPY.clearOne(COPY.picks) }));
  expect(onChange).toHaveBeenCalledWith({ flag: 'any' });
});

it.each([
  ['a name that matches nothing at all', { title: 'zebra', flag: 'pick' as const }, undefined],
  ['a name search with no other filter', { title: 'zebra' }, undefined],
  ['filters with no name', { flag: 'pick' as const }, undefined],
  ['a result that is not a photo search', { title: 'chair', flag: 'pick' as const }, 'Nothing here.'],
])('offers only Clear Filters for %s', (_, query, message) => {
  show(query, message);
  expect(buttons()).toEqual([COPY.clear]);
});
