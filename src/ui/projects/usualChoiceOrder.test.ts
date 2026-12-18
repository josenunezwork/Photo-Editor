import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { usualChoiceFirst } from './usualChoiceOrder';

const photos = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id }));
const ids = (list: readonly { readonly id: string }[]) => list.map(photo => photo.id).join('');
const idOf = (photo: { readonly id: string }) => photo.id;

it('puts the marked photos first and keeps the order inside both parts', () => {
  expect(ids(usualChoiceFirst(photos, idOf, new Set(['e', 'b'])))).toBe('beacdf');
  expect(ids(usualChoiceFirst(photos, idOf, new Set(['f'])))).toBe('fabcde');
  expect(ids(usualChoiceFirst(photos, idOf, new Set(['d', 'c', 'f'])))).toBe('cdfabe');
});

it('returns the same array when no photo is marked', () => {
  expect(usualChoiceFirst(photos, idOf, new Set())).toBe(photos);
});

it('returns the same array when nothing would move', () => {
  // Marked photos that are not in the list, and a list that is marked from end to end.
  expect(usualChoiceFirst(photos, idOf, new Set(['x', 'y']))).toBe(photos);
  expect(usualChoiceFirst(photos, idOf, new Set(['a', 'b', 'c', 'd', 'e', 'f', 'x']))).toBe(photos);
  const none: readonly { readonly id: string }[] = [];
  expect(usualChoiceFirst(none, idOf, new Set(['a']))).toBe(none);
});

it('does not change the list it was given', () => {
  const before = ids(photos);
  usualChoiceFirst(photos, idOf, new Set(['e', 'b']));
  expect(ids(photos)).toBe(before);
});

it('imports nothing, so the page that loads it with the grid loads nothing else', () => {
  expect(readFileSync(new URL('./usualChoiceOrder.ts', import.meta.url), 'utf8')).not.toMatch(/\bimport\b[^\n]*['"(]/);
});
