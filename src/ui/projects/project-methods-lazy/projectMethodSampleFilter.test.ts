import { expect, it } from 'vitest';
import { filterSampleOptionsByTitle } from './projectMethodSampleFilter';

const options = [{ id: 'b', title: 'Box 002-02-Recessed' }, { id: 'a', title: 'Box 001' }, { id: 'c', title: 'box 002-02-recessed' }];
const title = (option: { title: string }) => option.title;

it('returns the same list for an empty or blank query', () => {
  expect(filterSampleOptionsByTitle(options, '', title)).toBe(options);
  expect(filterSampleOptionsByTitle(options, '  ', title)).toBe(options);
});
it('matches case-insensitively, keeps order and ids, and keeps duplicate titles apart', () => {
  expect(filterSampleOptionsByTitle(options, '002-02-RECESSED', title).map(option => option.id)).toEqual(['b', 'c']);
});
it('returns nothing when no title matches', () => {
  expect(filterSampleOptionsByTitle(options, 'zzz', title)).toEqual([]);
});
