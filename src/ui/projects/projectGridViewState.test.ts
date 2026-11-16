// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_PROJECT_PHOTO_QUERY } from './projectPhotoQueryModel';
import { gridArrowIndex, readProjectGridView, writeProjectGridView } from './projectGridViewState';

describe('project grid view preferences', () => {
  beforeEach(() => localStorage.clear());
  it('retains criteria, sort, selection, scroll and tile preferences independently per project', () => {
    writeProjectGridView('a', { query: { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'Spring', flag: 'pick' }, sort: 'rating', selected: ['photo-2'], scrollTop: 450 });
    writeProjectGridView('a', { square: true, size: 2 });
    expect(readProjectGridView('a')).toMatchObject({ query: { title: 'Spring', flag: 'pick' }, sort: 'rating', selected: ['photo-2'], scrollTop: 450, square: true, size: 2 });
    expect(readProjectGridView('b')).toMatchObject({ query: EMPTY_PROJECT_PHOTO_QUERY, sort: 'added', selected: [], scrollTop: 0 });
  });
  it('rejects broken or unbounded saved preferences', () => {
    localStorage.setItem('gimpshop.projectGrid.v1:a', '{');
    expect(readProjectGridView('a').size).toBe(1);
    localStorage.setItem('gimpshop.projectGrid.v1:a', JSON.stringify({ size: 100, sort: 'oops', scrollTop: -20, selected: [null, 42, 'ok'], query: { title: 'x'.repeat(900), rating: 99, source: 'nonsense' } }));
    expect(readProjectGridView('a')).toMatchObject({ size: 1, sort: 'added', scrollTop: 0, selected: ['ok'], query: { rating: 'any', source: 'any' } });
    expect(readProjectGridView('a').query.title).toHaveLength(512);
  });
  it('moves by actual columns and stops at project boundaries', () => {
    expect(gridArrowIndex(4, 'ArrowDown', 6, 20)).toBe(10);
    expect(gridArrowIndex(4, 'ArrowUp', 6, 20)).toBe(0);
    expect(gridArrowIndex(19, 'ArrowRight', 6, 20)).toBe(19);
    expect(gridArrowIndex(0, 'ArrowLeft', 6, 20)).toBe(0);
  });
});
