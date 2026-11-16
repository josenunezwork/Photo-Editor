import { afterEach, expect, it } from 'vitest';
import { sessionCropRatio, sessionCropRect, useCropSession } from './cropSession';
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
