// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NEWER_MARK, STORE_ROWS, type StoreRow, type StoreWindow } from './storedEverywhere.testing';

/** A window of its own: its modules remember only what it read. */
const openWindow = (row: StoreRow): Promise<StoreWindow> => { vi.resetModules(); return row.open(); };
const full = () => vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
let notices = 0;
const heard = (event: Event) => { event.preventDefault(); notices += 1; };

beforeEach(() => { localStorage.clear(); notices = 0; addEventListener('gimpshop:settings-not-stored', heard); });
afterEach(() => { vi.restoreAllMocks(); removeEventListener('gimpshop:settings-not-stored', heard); });

it.each(STORE_ROWS)('$key loses nothing to a second window', async (row) => {
  const here = await openWindow(row);
  const there = await openWindow(row);
  here.save('mark-1'); there.save('mark-2'); here.save('mark-3');
  const later = await openWindow(row);
  expect(['mark-1', 'mark-2', 'mark-3'].filter(mark => !later.has(mark))).toEqual([]);
});

it.each(STORE_ROWS)('$key keeps what only a newer version can read', async (row) => {
  localStorage.setItem(row.key, row.newer);
  (await openWindow(row)).save('mark-1');
  expect(localStorage.getItem(row.key)).toContain(NEWER_MARK);
  expect((await openWindow(row)).has('mark-1')).toBe(true);

  // A whole value in a form of its own is never written over, and the save is not called kept.
  const unknown = `"${NEWER_MARK}"`;
  localStorage.setItem(row.key, unknown);
  const told = (await openWindow(row)).save('mark-2');
  expect(localStorage.getItem(row.key)).toBe(unknown);
  expect(told === false || notices === 1).toBe(true);
});

it.each(STORE_ROWS)('$key says that a full disk refused it, and keeps what was there', async (row) => {
  const here = await openWindow(row);
  here.save('mark-1');
  const before = localStorage.getItem(row.key);
  const disk = full();
  const told = here.save('mark-2');
  expect(told === false || (told === null && notices === 1)).toBe(true);
  expect(localStorage.getItem(row.key)).toBe(before);
  disk.mockRestore();
  here.save('mark-3');
  expect((await openWindow(row)).has('mark-3')).toBe(true);
});
