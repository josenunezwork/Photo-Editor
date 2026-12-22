import { expect, it } from 'vitest';
import { sameNameNumbers } from './sameNameNumbers';

const photos = (...titles: string[]) => titles.map((title, index) => ({ id: `p${index + 1}`, title }));

it('numbers only photos that share a shown name, by their place in the grid', () => {
  expect([...sameNameNumbers(photos('mug.jpg', 'jar.jpg', 'mug.jpg', 'can.jpg', 'mug.jpg '))]).toEqual([['p1', 1], ['p3', 3], ['p5', 5]]);
});

it('gives the same empty map while every name differs, so no tile draws again for it', () => {
  expect(sameNameNumbers(photos('a', 'b')).size).toBe(0);
  expect(sameNameNumbers(photos('a', 'b'))).toBe(sameNameNumbers([]));
});
