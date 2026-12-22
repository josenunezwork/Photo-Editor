import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { projectPhotoActiveFilters } from './projectPhotoActiveFilters';
import { EMPTY_PROJECT_PHOTO_QUERY, filterProjectPhotos } from './projectPhotoQueryModel';

const photo = (id: string): LibraryDocumentRef => ({ id, title: id, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${id}` } } as LibraryDocumentRef);

describe('the "usual-choice" look filter', () => {
  it('keeps exactly the photos of the id set the page passes, and none without it', () => {
    const refs = ['a', 'b', 'c'].map(photo);
    const query = { ...EMPTY_PROJECT_PHOTO_QUERY, lookState: 'usual-choice' as const };
    expect(filterProjectPhotos(refs, query, new Map(), new Set(['b'])).map(ref => ref.id)).toEqual(['b']);
    expect(filterProjectPhotos(refs, query, new Map())).toEqual([]);
    expect(projectPhotoActiveFilters(query)[0]?.label).toBe('Your usual choice');
  });
});
