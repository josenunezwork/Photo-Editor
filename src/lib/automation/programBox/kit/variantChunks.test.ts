import { expect, it } from 'vitest';

import { chunksOf, partBytes, partIn, photosOfRow, rowsAProgram, sampleRows, variantKey } from './variantChunks';

it('puts the rows of one photo into one part, a long run of them into as few as hold it, and leaves out what is made', () => {
  const photos = ['b.jpg', 'a.jpg', 'b.jpg', '', 'a.jpg', 'b.jpg', 'c.jpg', 'a.jpg'];
  expect(chunksOf(photos, [0, 1, 2, 3, 4, 5, 6, 7], 4)).toEqual([[3, 1, 4, 7], [0, 2, 5, 6]]);
  expect(chunksOf(photos, [0, 1, 2, 4, 5, 7], 2)).toEqual([[1, 4], [7], [0, 2], [5]]);
  expect(chunksOf(photos, [], 4)).toEqual([]);
  expect([rowsAProgram(1), rowsAProgram(6), rowsAProgram(500)]).toEqual([100, 16, 1]);
});

it('knows the photos of a row by the files that are there, and takes a part only as a list of places', () => {
  const names = ['card.psd', 'photos/mug.jpg', 'photos/vase.jpg'];
  expect([photosOfRow(names, { name: 'Terra', photo: 'mug.jpg', price: '$12' }), photosOfRow(names, { name: 'Vase', price: '$9' })]).toEqual(['photos/mug.jpg', 'photos/vase.jpg']);
  expect([partIn(partBytes([4, 0, 7])), partIn(new TextEncoder().encode('{"rows": [1, "2"]}')), partIn(new TextEncoder().encode('all'))]).toEqual([[4, 0, 7], null, null]);
});

it('tries the first row, the longest words and the widest photo before the rest, and makes one file anew for one changed price', () => {
  const rows = [{ name: 'Mug', photo: 'a.jpg' }, { name: 'A very long name for a small jug', photo: 'b.jpg' }, { name: 'Tray', photo: 'wide.jpg' }, { name: 'Cup', photo: 'c.jpg' }];
  expect(sampleRows(rows, ({ photo }) => (photo === 'wide.jpg' ? 3 : 1))).toEqual([0, 1, 2]);
  expect(sampleRows([])).toEqual([]);
  const key = (price: string, name = 'Mug'): string => variantKey({ pattern: 'p', put: 'Price ← price', row: { price, name }, size: '200x200', name: 'Mug', photos: ['x'] });
  expect([key('$9') === key('$9'), key('$9') === key('$10'), variantKey({ pattern: 'p', put: '', row: { a: '1', b: '2' }, size: 's', name: 'n', photos: [] }) === variantKey({ pattern: 'p', put: '', row: { b: '2', a: '1' }, size: 's', name: 'n', photos: [] })]).toEqual([true, false, true]);
});
