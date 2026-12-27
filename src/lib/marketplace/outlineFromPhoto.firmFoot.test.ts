import { expect, it } from 'vitest';
import { mendOutline } from './outlineFromPhoto';

/** A product on a white sheet whose outline, as a model draws it, fades out over its last ten rows. */
function fadedFoot(product: readonly number[], last: (depth: number) => readonly number[]) {
  const size = 320, rgba = new Uint8Array(size * size * 4), alpha = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, inside = x >= 80 && x < 240 && y >= 50 && y < 260, depth = y - 250;
    rgba.set([...(!inside ? [246, 246, 246] : depth < 0 ? product : last(depth)), 255], i * 4);
    if (inside) alpha[i] = depth < 0 ? 255 : 250 - depth * 12;
  }
  const { mask } = mendOutline({ width: size, height: size, rgba }, alpha, [255, 255, 255], true)!;
  return (row: number) => mask[(250 + row) * size + 160]!;
}

it('makes the foot of a dark bottle solid where a model left it half clear', () => {
  const foot = fadedFoot([30, 28, 32], () => [24, 22, 26]);
  for (let row = 5; row < 8; row++) expect(foot(row), `row ${row}`).toBe(255);
});

it('leaves a shadow soft under a gold ring, however much of the gold it has taken on', () => {
  const foot = fadedFoot([170, 120, 40], depth => [140 + depth * 4, 118 + depth * 4, 96 + depth * 6]);
  for (let row = 5; row < 8; row++) expect(foot(row), `row ${row}`).toBeLessThan(255);
});
