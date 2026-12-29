import { expect, it } from 'vitest';

import { MOST_PART, PART_SHAPES, partFor } from './part';

const PHOTO = { width: 1600, height: 1067 };
it('takes the hole with room around it, inside the photo, in a shape the model draws in', () => {
  for (const hole of [{ left: 800, top: 600, right: 1300, bottom: 960 }, { left: 0, top: 0, right: 60, bottom: 40 }, { left: 1500, top: 100, right: 1600, bottom: 900 }, { left: 100, top: 700, right: 1400, bottom: 1000 }]) {
    const part = partFor(hole, PHOTO);
    if (!part) throw new Error('no part');
    const { box, shape } = part, [across, down] = shape.split(':').map(Number) as [number, number], wide = box.right - box.left, high = box.bottom - box.top;
    expect(PART_SHAPES).toContain(shape);
    expect(Math.abs(wide / high / (across / down) - 1)).toBeLessThan(0.01);
    expect(box.left >= 0 && box.top >= 0 && box.right <= PHOTO.width && box.bottom <= PHOTO.height && Math.max(wide, high) <= MOST_PART).toBe(true);
    expect(box.left <= hole.left && box.top <= hole.top && box.right >= hole.right && box.bottom >= hole.bottom).toBe(true);
  }
});

it('sends nothing when the place is larger than the model can draw', () => {
  expect(partFor({ left: 0, top: 0, right: 3000, bottom: 1000 }, { width: 4000, height: 3000 })).toBeNull();
});

it('takes all of the photo when the part would be most of it', () => {
  expect(partFor({ left: 0, top: 500, right: 720, bottom: 1600 }, { width: 1200, height: 1600 })).toEqual({ box: { left: 0, top: 0, right: 1200, bottom: 1600 }, shape: '3:4' });
});
