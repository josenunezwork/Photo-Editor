import { expect, it } from 'vitest';
import { lookFramePhotos } from './lookFramePhotos';

const many = (count: number, width: number, height: number, step = 0) =>
  Array.from({ length: count }, (_, index) => ({ width: width + index * step, height: height + index * step }));

it('keeps the size a set has, though a few photos are smaller', () => {
  const photos = [...many(30, 3000, 4000), ...many(10, 900, 1200, 1)];
  expect(lookFramePhotos(photos)).toBe(photos);
});

it('does not let two equal large photos set the frame of a mixed set', () => {
  const [frame, ...others] = lookFramePhotos([...many(2, 3000, 4000), ...many(38, 1200, 1600, 5)]);
  expect(others).toEqual([]);
  expect(frame!.height).toBe(1650);
  expect(frame!.width / frame!.height).toBeCloseTo(0.75, 2);
});
