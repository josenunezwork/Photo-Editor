import { expect, it } from 'vitest';
import { buildProductFamilyLayout, productFamilyArrowTarget, productFamilyPhotosInBox } from './productFamilyWindow';

const photos = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => ({ id: `p${from + index}` }));
// Three columns of 100 px tiles 10 px apart: p1–p5 in the first group, p6–p7 in the second.
const sections = [
  { id: 'a', photos: photos(1, 5), top: 50, width: 320, tileHeight: 90, gap: 10 },
  { id: 'b', photos: photos(6, 7), top: 300, width: 320, tileHeight: 90, gap: 10 },
];
const layout = buildProductFamilyLayout(sections, 100);
const shown = photos(1, 7);
const go = (id: string, key: string) => productFamilyArrowTarget(layout, shown, id, key);

it('moves Up and Down by row, across groups and onto a short row’s last photo', () => {
  expect(go('p2', 'ArrowDown')).toBe('p5');
  expect(go('p3', 'ArrowDown')).toBe('p5');
  expect(go('p5', 'ArrowDown')).toBe('p7');
  expect(go('p6', 'ArrowUp')).toBe('p4');
  expect(go('p4', 'ArrowUp')).toBe('p1');
  expect(go('p2', 'ArrowUp')).toBeNull();
  expect(go('p7', 'ArrowDown')).toBeNull();
});

it('moves Left, Right, Home and End in reading order', () => {
  expect(go('p5', 'ArrowRight')).toBe('p6');
  expect(go('p1', 'ArrowLeft')).toBeNull();
  expect(go('p4', 'Home')).toBe('p1');
  expect(go('p4', 'End')).toBe('p7');
});

it('finds the photos a box touches in every group, and none in the gaps', () => {
  const inBox = (left: number, top: number, right: number, bottom: number) =>
    productFamilyPhotosInBox(layout, sections, { left: 20, width: 100, gap: () => 10 }, { left, top, right, bottom });
  expect(inBox(140, 100, 200, 320)).toEqual(['p2', 'p5', 'p7']);
  expect(inBox(121, 60, 129, 400)).toEqual([]);
  expect(inBox(0, 245, 400, 299)).toEqual([]);
});
