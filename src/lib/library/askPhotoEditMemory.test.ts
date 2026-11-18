// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import {
  ASK_PHOTO_EDIT_MEMORY_KEEP_LIMIT, ASK_PHOTO_EDIT_MEMORY_KEY, clearAskPhotoEditMemory, readAskPhotoEditMemory, recordAskPhotoKeep,
  type StoredAskKeep,
} from './askPhotoEditMemory';

beforeEach(() => { localStorage.clear(); });
const warm = (visit = 'visit-1', temperaturePermille = 480): StoredAskKeep => ({
  visit, effects: [{ id: 'effect-1', type: 'color-temperature', print: '0123456789abcdef' }], wordings: ['make it warmer'],
  operations: [{ kind: 'temperature', values: { temperaturePermille, tintPermille: 0 } }],
});

it('remembers a Keep per photo across a fresh module session, as names and numbers only', async () => {
  const extra = { ...warm(), pixels: [255, 0, 0], providerKey: 'secret', operations: [{ kind: 'temperature', values: { temperaturePermille: 480, tintPermille: 0 }, mask: [1] }] };
  expect(recordAskPhotoKeep('photo-a', extra as StoredAskKeep)).toBe(true);
  vi.resetModules();
  const reloaded = await import('./askPhotoEditMemory');
  expect(reloaded.readAskPhotoEditMemory('photo-a')).toEqual([warm()]);
  expect(reloaded.readAskPhotoEditMemory('photo-b')).toEqual([]);
  expect(localStorage.getItem(ASK_PHOTO_EDIT_MEMORY_KEY)).not.toMatch(/pixels|providerKey|secret|mask/);
});

it('replaces the entry of the same visit and keeps a bounded history of visits', () => {
  recordAskPhotoKeep('photo', warm('visit-1', 300));
  recordAskPhotoKeep('photo', warm('visit-1', 480));
  expect(readAskPhotoEditMemory('photo')).toEqual([warm('visit-1', 480)]);
  for (let index = 2; index <= ASK_PHOTO_EDIT_MEMORY_KEEP_LIMIT + 2; index++) recordAskPhotoKeep('photo', warm(`visit-${index}`));
  const keeps = readAskPhotoEditMemory('photo');
  expect(keeps).toHaveLength(ASK_PHOTO_EDIT_MEMORY_KEEP_LIMIT);
  expect(keeps.at(-1)?.visit).toBe(`visit-${ASK_PHOTO_EDIT_MEMORY_KEEP_LIMIT + 2}`);
});

it('reads a record it cannot trust as nothing remembered', () => {
  const stored = (value: unknown) => { localStorage.setItem(ASK_PHOTO_EDIT_MEMORY_KEY, JSON.stringify(value)); return readAskPhotoEditMemory('photo'); };
  const keep = warm();
  expect(stored({ version: 1, photos: [{ key: 'photo', keeps: [keep] }] })).toEqual([keep]);
  expect(stored({ version: 2, photos: [{ key: 'photo', keeps: [keep] }] })).toEqual([]);
  expect(stored({ photos: [{ key: 'photo', keeps: [keep] }] })).toEqual([]);
  expect(stored({ version: 1, photos: [{ key: 'photo', keeps: [{ ...keep, operations: [{ kind: 'temperature', values: { temperaturePermille: '480' } }] }] }] })).toEqual([]);
  expect(stored({ version: 1, photos: [{ key: 'photo', keeps: [{ ...keep, operations: [{ kind: 'temperature', values: { temperaturePermille: 0.5 } }] }] }] })).toEqual([]);
  expect(stored({ version: 1, photos: [{ key: 'photo', keeps: [{ ...keep, effects: [] }] }] })).toEqual([]);
  expect(stored({ version: 1, photos: [{ key: 'photo', keeps: [{ ...keep, effects: [{ id: 'effect-1', type: 'color-temperature' }] }] }] })).toEqual([]);
  expect(stored({ version: 1, photos: [{ key: 'photo', keeps: Array.from({ length: ASK_PHOTO_EDIT_MEMORY_KEEP_LIMIT + 1 }, () => keep) }] })).toEqual([]);
  localStorage.setItem(ASK_PHOTO_EDIT_MEMORY_KEY, '{not json');
  expect(readAskPhotoEditMemory('photo')).toEqual([]);
});

it('never overwrites a record another version owns, and replaces an unreadable one of its own', () => {
  const newer = JSON.stringify({ version: 2, photos: [] });
  localStorage.setItem(ASK_PHOTO_EDIT_MEMORY_KEY, newer);
  expect(recordAskPhotoKeep('photo', warm())).toBe(false);
  expect(clearAskPhotoEditMemory('photo')).toBe(false);
  expect(localStorage.getItem(ASK_PHOTO_EDIT_MEMORY_KEY)).toBe(newer);
  localStorage.setItem(ASK_PHOTO_EDIT_MEMORY_KEY, '{not json');
  expect(recordAskPhotoKeep('photo', warm())).toBe(true);
  expect(readAskPhotoEditMemory('photo')).toEqual([warm()]);
});

it('forgets one photo without touching the others', () => {
  recordAskPhotoKeep('photo-a', warm());
  recordAskPhotoKeep('photo-b', warm());
  expect(clearAskPhotoEditMemory('photo-a')).toBe(true);
  expect(readAskPhotoEditMemory('photo-a')).toEqual([]);
  expect(readAskPhotoEditMemory('photo-b')).toEqual([warm()]);
  clearAskPhotoEditMemory('photo-b');
  expect(localStorage.getItem(ASK_PHOTO_EDIT_MEMORY_KEY)).toBeNull();
});
