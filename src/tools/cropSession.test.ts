import { afterEach, expect, it } from 'vitest';
import { refitCropRect, sessionCropRatio, sessionCropRect, useCropSession } from './cropSession';
const initial = useCropSession.getState();
afterEach(() => useCropSession.setState(initial));
it('remembers custom aspect and orientation without writing a project', () => {
  const document = { width: 6000, height: 4000 };
  expect(sessionCropRatio('original', document)).toBe(1.5);
  expect(sessionCropRect('4:5', document)).toEqual({ x: 1400, y: 0, w: 3200, h: 4000 });
  useCropSession.setState({ flipped: true });
  expect(sessionCropRatio('4:5', document)).toBe(1.25);
  useCropSession.setState({ custom: true, width: 7, height: 3 });
  expect(sessionCropRatio('original', document)).toBe(3 / 7);
  expect(sessionCropRect('original', document).w / sessionCropRect('original', document).h).toBeCloseTo(3 / 7);
});

it('refits a box to a new ratio round its own middle, and comes back to the same box', () => {
  const document = { width: 1200, height: 800 };
  const box = { x: 700, y: 100, w: 300, h: 200 };
  const square = refitCropRect(box, 1, document);
  expect(square).toEqual({ x: 750, y: 100, w: 200, h: 200 });
  expect(refitCropRect(square, 1.5, document)).toEqual(box);
  expect(refitCropRect(box, null, document)).toEqual(box);
  expect(refitCropRect({ x: 0, y: 0, w: 1200, h: 800 }, 1, document)).toEqual({ x: 200, y: 0, w: 800, h: 800 });
  // Turned upright beside the edge, it moves in instead of leaving the photo.
  expect(refitCropRect({ x: 0, y: 600, w: 300, h: 200 }, 2 / 3, document)).toMatchObject({ y: 600, h: 200 });
});
