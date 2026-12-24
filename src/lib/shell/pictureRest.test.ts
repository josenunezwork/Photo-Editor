import { afterEach, expect, it, vi } from 'vitest';
import { restPictures, usePictureRest } from './pictureRest';

afterEach(() => { vi.useRealTimers(); });
const rest = () => usePictureRest.getState().rest;

it('keeps a service’s last answer for the time given, and drops it sooner when a picture comes', () => {
  vi.useFakeTimers();
  restPictures('agy', 'No room.', 1_000);
  vi.advanceTimersByTime(600);
  // A later answer starts its own time.
  restPictures('agy', 'Limit reached.', 1_000);
  vi.advanceTimersByTime(600);
  expect(rest()).toEqual({ provider: 'agy', text: 'Limit reached.' });
  vi.advanceTimersByTime(400);
  expect(rest()).toBeNull();
  restPictures('agy', 'No room.', 1_000);
  // Another service's picture says nothing about this one.
  restPictures('gemini', null);
  expect(rest()).not.toBeNull();
  restPictures('agy', null);
  expect(rest()).toBeNull();
});
