// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_PROJECT_PHOTO_QUERY } from './projectPhotoQueryModel';
import { readProjectGridScrollTop, writeProjectGridScrollTop } from './projectGridScrollState';
import {
  PROJECT_GRID_REASON_HEIGHT, estimatedProjectGridTileHeight, gridArrowIndex, isMostlySquareProject, projectGridColumns, projectGridLayout, projectGridRange,
  projectGridVisibleRange, readProjectGridView, writeProjectGridView,
} from './projectGridViewState';

describe('project grid view preferences', () => {
  beforeEach(() => localStorage.clear());
  it('retains criteria, sort, selection, scroll and tile preferences independently per project', () => {
    writeProjectGridView('a', { query: { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'Spring', flag: 'pick' }, sort: 'rating', selected: ['photo-2'], scrollTop: 450 });
    expect(readProjectGridView('a').squareExplicit).toBeUndefined();
    writeProjectGridView('a', { square: true, groupByProduct: true, size: 2 });
    expect(readProjectGridView('a')).toMatchObject({ query: { title: 'Spring', flag: 'pick' }, sort: 'rating', selected: ['photo-2'], scrollTop: 450, square: true, squareExplicit: true, groupByProduct: true, size: 2 });
    writeProjectGridView('a', { square: false });
    expect(readProjectGridView('a')).toMatchObject({ square: false, squareExplicit: true });
    expect(readProjectGridView('b')).toMatchObject({ query: EMPTY_PROJECT_PHOTO_QUERY, sort: 'added', selected: [], scrollTop: 0, groupByProduct: false });
  });
  it('reads and updates scrollTop via the boot-safe helper without clobbering other view fields', () => {
    writeProjectGridView('a', { query: { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'Spring', flag: 'pick' }, sort: 'rating', selected: ['photo-2'], scrollTop: 120 });
    expect(readProjectGridScrollTop('a')).toBe(120);
    writeProjectGridScrollTop('a', 480);
    expect(readProjectGridScrollTop('a')).toBe(480);
    expect(readProjectGridView('a')).toMatchObject({ query: { title: 'Spring', flag: 'pick' }, sort: 'rating', selected: ['photo-2'], scrollTop: 480 });
    writeProjectGridScrollTop('fresh', 250);
    expect(readProjectGridScrollTop('fresh')).toBe(250);
    expect(readProjectGridView('fresh')).toMatchObject({ query: EMPTY_PROJECT_PHOTO_QUERY, sort: 'added', scrollTop: 250 });
    localStorage.setItem('gimpshop.projectGrid.v1:broken', '{');
    expect(readProjectGridScrollTop('broken')).toBe(0);
    writeProjectGridScrollTop('broken', -10);
    expect(readProjectGridScrollTop('broken')).toBe(0);
  });
  it('detects mostly-square catalogues at the 60% threshold', () => {
    expect(isMostlySquareProject([])).toBe(false);
    expect(isMostlySquareProject([
      { width: 1000, height: 1000 },
      { width: 320, height: 320 },
      { width: 1000, height: 950 },
      { width: 525, height: 639 },
      { width: 800, height: 528 },
    ])).toBe(true);
    expect(isMostlySquareProject([
      { width: 1000, height: 1000 },
      { width: 1000, height: 1000 },
      { width: 525, height: 639 },
      { width: 800, height: 528 },
      { width: 4000, height: 3000 },
    ])).toBe(false);
  });
  it('rejects broken or unbounded saved preferences', () => {
    localStorage.setItem('gimpshop.projectGrid.v1:a', '{');
    expect(readProjectGridView('a').size).toBe(1);
    localStorage.setItem('gimpshop.projectGrid.v1:a', JSON.stringify({ size: 100, sort: 'oops', scrollTop: -20, selected: [null, 42, 'ok'], query: { title: 'x'.repeat(900), rating: 99, source: 'nonsense', size: 'huge', shape: 'round', lookState: 'bogus' } }));
    expect(readProjectGridView('a')).toMatchObject({ size: 1, sort: 'added', scrollTop: 0, selected: ['ok'], query: { rating: 'any', source: 'any', size: 'any', shape: 'any', lookState: 'any' } });
    expect(readProjectGridView('a').query.title).toHaveLength(512);
  });
  it('preserves lookState held and fixed across partial scroll/selection writes and reload', () => {
    writeProjectGridView('held-proj', { query: { ...EMPTY_PROJECT_PHOTO_QUERY, lookState: 'held' } });
    writeProjectGridView('held-proj', { scrollTop: 320, selected: ['p1'] });
    expect(readProjectGridView('held-proj')).toMatchObject({ query: { lookState: 'held' }, scrollTop: 320, selected: ['p1'] });

    writeProjectGridView('fixed-proj', { query: { ...EMPTY_PROJECT_PHOTO_QUERY, lookState: 'fixed' } });
    writeProjectGridView('fixed-proj', { scrollTop: 640 });
    expect(readProjectGridView('fixed-proj')).toMatchObject({ query: { lookState: 'fixed' }, scrollTop: 640 });
  });
  it('moves by actual columns and stops at project boundaries', () => {
    expect(gridArrowIndex(4, 'ArrowDown', 6, 20)).toBe(10);
    expect(gridArrowIndex(4, 'ArrowUp', 6, 20)).toBe(4);
    expect(gridArrowIndex(16, 'ArrowDown', 6, 20)).toBe(19);
    expect(gridArrowIndex(18, 'ArrowDown', 6, 20)).toBe(18);
    expect(gridArrowIndex(19, 'ArrowRight', 6, 20)).toBe(19);
    expect(gridArrowIndex(0, 'ArrowLeft', 6, 20)).toBe(0);
  });
});

describe('project grid row windowing', () => {
  const photos = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `p${index.toString()}` }));
  it('counts columns the way CSS auto-fill does, with the 8px gap', () => {
    expect(projectGridColumns(1200, 172)).toBe(6);
    expect(projectGridColumns(1072, 172)).toBe(6);
    expect(projectGridColumns(1071, 172)).toBe(5);
    expect(projectGridColumns(40, 236)).toBe(1);
  });
  it('estimates a fixed or square tile from the thumbnail box plus its title row', () => {
    expect(estimatedProjectGridTileHeight(140, false, 1200, 6)).toBe(170);
    expect(estimatedProjectGridTileHeight(140, true, 1200, 6)).toBeCloseTo((1200 - 40) / 6 + 28);
  });
  it('makes a row taller only when one of its photos carries a triage reason', () => {
    const shown = photos(13);
    const layout = projectGridLayout(shown, new Map([['p7', 'Soft']]), 6, 170, PROJECT_GRID_REASON_HEIGHT);
    expect(layout.rows).toBe(3);
    expect([...layout.offsets]).toEqual([0, 178, 178 + 218, 178 + 218 + 178]);
  });
  it('mounts the rows under the viewport plus two rows of overscan on each side', () => {
    const layout = projectGridLayout(photos(2000), new Map(), 6, 170, PROJECT_GRID_REASON_HEIGHT);
    expect(projectGridRange(layout, 0, 800)).toEqual({ startRow: 0, endRow: 7 });
    expect(projectGridRange(layout, 178 * 100, 800)).toEqual({ startRow: 98, endRow: 107 });
    // A viewport still above the grid mounts its first rows; one past its end mounts its last rows.
    expect(projectGridRange(layout, -2000, 800)).toEqual({ startRow: 0, endRow: 3 });
    expect(projectGridRange(layout, 1e9, 800)).toEqual({ startRow: layout.rows - 3, endRow: layout.rows });
    expect(projectGridRange(projectGridLayout([], new Map(), 6, 170, 40), 0, 800)).toEqual({ startRow: 0, endRow: 0 });
  });
  it('picks fully visible rows inside the viewport before falling back to clipped edge rows', () => {
    const layout = projectGridLayout(photos(2000), new Map(), 6, 170, PROJECT_GRID_REASON_HEIGHT);
    expect(projectGridVisibleRange(layout, 178 * 200, 800)).toEqual({ startRow: 200, endRow: 204 });
    expect(projectGridVisibleRange(layout, 178 * 200 + 60, 800)).toEqual({ startRow: 201, endRow: 204 });
    expect(projectGridVisibleRange(layout, 120, 100)).toEqual({ startRow: 0, endRow: 2 });
    expect(projectGridVisibleRange(layout, -2000, 800)).toEqual({ startRow: 0, endRow: 1 });
    expect(projectGridVisibleRange(layout, 1e9, 800)).toEqual({ startRow: layout.rows - 1, endRow: layout.rows });
    expect(projectGridVisibleRange(projectGridLayout([], new Map(), 6, 170, 40), 0, 800)).toEqual({ startRow: 0, endRow: 0 });
  });
});
