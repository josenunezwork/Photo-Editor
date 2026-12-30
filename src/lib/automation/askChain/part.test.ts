import { expect, it } from 'vitest';

import { MOST_PART, PART_SHAPES, partFor, PLAN_SHAPES, wholePart } from './part';
import { apart, blank, enlarged, scaled } from './picture';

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

it('takes all of a photo in the nearest shape, and makes small what was made large', () => {
  expect(wholePart({ width: 1600, height: 1066 })).toMatchObject({ shape: '3:2', by: 1 });
  expect(wholePart({ width: 4000, height: 3000 })).toEqual({ shape: '4:3', by: 0.512, size: { width: 2048, height: 1536 } });
  // A banner is squeezed a little, so that its sides are in it; a ribbon is refused.
  expect([wholePart({ width: 1200, height: 450 }), wholePart({ width: 4000, height: 400 })]).toEqual([{ shape: '21:9', by: 1, size: { width: 1200, height: 514 } }, null]);
  // Antigravity's tool takes fewer shapes, and refuses a call with another one.
  expect(PLAN_SHAPES).toEqual(['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16']);
  expect([wholePart({ width: 1000, height: 800 }, 'agy'), wholePart({ width: 1200, height: 514 }, 'agy')]).toEqual([{ shape: '4:3', by: 1, size: { width: 1067, height: 800 } }, { shape: '16:9', by: 1, size: { width: 1200, height: 675 } }]);
  const photo = blank(300, 200);
  for (let p = 0; p < 60_000; p += 1) { const x = p % 300, y = (p - x) / 300; photo.data.set(x >= 60 && x < 90 && y >= 60 && y < 90 ? [40, 40, 40, 255] : [200, 180, 150, 255], p * 4); }
  expect(Math.max(...apart(scaled(enlarged(photo, { width: 600, height: 400 }), 300), photo))).toBeLessThan(60);
});
