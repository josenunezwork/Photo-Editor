import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { noteStoredBytes, storageRoom } from './storageRoom';

const GIB = 1024 ** 3;
const browserSays = (usage: number, quota: number) => {
  const estimate = vi.fn(async () => ({ usage, quota }));
  vi.stubGlobal('navigator', { storage: { estimate } });
  return estimate;
};
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('asks the browser once while there is plenty of room, again after a while, and at once for the exact figure', async () => {
  const estimate = browserSays(GIB, 100 * GIB);
  await Promise.all([storageRoom(), storageRoom()]);
  expect(await storageRoom()).toEqual({ usage: GIB, quota: 100 * GIB });
  expect(estimate).toHaveBeenCalledTimes(1);
  await storageRoom({ fresh: true });
  expect(estimate).toHaveBeenCalledTimes(2);
  // 98 GiB written since then leave less than the browser has to be asked about.
  noteStoredBytes(98 * GIB);
  await storageRoom();
  expect(estimate).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(10 * 60_000);
  await storageRoom();
  expect(estimate).toHaveBeenCalledTimes(4);
});

it('asks every time once room is short, and says nothing where the browser does not', async () => {
  const estimate = browserSays(99 * GIB, 100 * GIB);
  await storageRoom();
  await storageRoom();
  expect(estimate).toHaveBeenCalledTimes(2);
  vi.stubGlobal('navigator', {});
  expect(storageRoom()).toBeNull();
});
