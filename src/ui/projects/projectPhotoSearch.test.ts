import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { sortDocuments } from './browserModel';
import { EMPTY_PROJECT_PHOTO_QUERY, filterProjectPhotos, projectPhotoHitNeedsReset, searchProjectPhotos } from './projectPhotoQueryModel';
import { classifyProjectTileCullResult } from './projectTileCullModel';

const photo = (id: string, title: string, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id, title, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${id}` }, ...extra,
});
const search = (refs: readonly LibraryDocumentRef[], title: string) =>
  searchProjectPhotos(refs, { ...EMPTY_PROJECT_PHOTO_QUERY, title }).map(ref => ref.id);

describe('the project page photo search', () => {
  it('finds every word typed, in any order', () => {
    const refs = [photo('a', 'chair-red_01'), photo('b', 'chair-blue_01')];
    expect(search(refs, 'red chair')).toEqual(['a']);
    expect(search(refs, 'chair 01')).toEqual(['a', 'b']);
  });

  it('ignores accents, however the file system stored them', () => {
    expect(search([photo('a', 'Cafe\u0301 stool')], 'café')).toEqual(['a']);
    expect(search([photo('a', 'Café stool')], 'cafe')).toEqual(['a']);
  });

  it('finds a renamed photo by its original file name', () => {
    const renamed = photo('a', 'Front view', { originalFolder: { grantId: 'g', path: 'shoot/IMG_0012.jpg' } as LibraryDocumentRef['originalFolder'] });
    expect(search([renamed, photo('b', 'Back view')], 'img_0012')).toEqual(['a']);
  });

  it('finds a title saved without its extension, never one with another extension', () => {
    const refs = [photo('a', 'IMG_0012'), photo('b', 'IMG_0012.png'), photo('c', 'IMG_0012.jpg')];
    expect(search(refs, 'IMG_0012.jpg')).toEqual(['a', 'c']);
    expect(search(refs, '.png')).toEqual(['b']);
  });

  it('keeps a comma list as separate searches and never matches across two fields', () => {
    const refs = [photo('a', 'one'), photo('b', 'two'), photo('c', 'three')];
    expect(search(refs, 'one, two,')).toEqual(['a', 'b']);
    expect(search([photo('a', 'red', { product: { sku: 'x1' } })], 'redx1')).toEqual([]);
  });

  it('returns the same list when nothing is asked, and agrees with the search-hit check', () => {
    const refs = [photo('a', 'chair red')];
    expect(searchProjectPhotos(refs, EMPTY_PROJECT_PHOTO_QUERY)).toBe(refs);
    expect(projectPhotoHitNeedsReset(refs, { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'red chair' }, 'a')).toBe(false);
  });

  it('does not call a photo just rated filtered out while the search still shows it', () => {
    const rated = photo('a', 'chair red', { rating: 4 });
    const settle = (title: string) => classifyProjectTileCullResult({ id: 'a', title: rated.title, next: null, previous: null }, { kind: 'rating', value: 4 },
      { status: 'changed', project: { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: [rated] } }, { ...EMPTY_PROJECT_PHOTO_QUERY, title });
    expect(settle('red chair')).toMatchObject({ status: 'changed', excluded: false });
    expect(settle('blue')).toMatchObject({ status: 'changed', excluded: true });
  });

  it('leaves the command line query literal', () => {
    expect(filterProjectPhotos([photo('a', 'chair red')], { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'red chair' })).toEqual([]);
  });

  it('gives the order a sort after filtering gave, for 2,000 photos', () => {
    const refs = Array.from({ length: 2_000 }, (_, i) => photo(`p${i}`, `SKU ${(i * 7) % 500} view`, { addedAt: i % 40, rating: i % 6 || undefined }));
    const query = { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'view 1' };
    for (const order of ['added', 'rating', 'title', 'capture'] as const) {
      expect(searchProjectPhotos(sortDocuments(refs, order), query)).toEqual(sortDocuments(searchProjectPhotos(refs, query), order));
    }
  });
});
