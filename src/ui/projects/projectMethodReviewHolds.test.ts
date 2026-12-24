// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { addHoldKeepingOthers, holdsHaveRoomFor, loadHolds, loadHoldsWithAsides, pruneHolds, setAsideHold, setHold, subscribeHolds } from './projectMethodReviewHolds';

const project = { id: 'p', createdAt: 10 };
const key = 'gimpshop.projectMethodReview.holds.v1:p:10';
const empty = { ok: true, holds: new Map() };

function holdStorage() {
  const values = new Map<string, string>();
  return {
    getItem: vi.fn((name: string) => values.get(name) ?? null),
    setItem: vi.fn((name: string, value: string) => { values.set(name, value); }),
  };
}

it('round trips holds and only removes the matching document identity', () => {
  const storage = holdStorage();
  expect(setHold(project, 'job', 1, 'old', true, storage)).toBe(true);
  expect(loadHolds(project, 'job', storage)).toEqual({ ok: true, holds: new Map([[1, 'old']]) });
  expect(setHold(project, 'job', 1, 'new', true, storage)).toBe(true);
  expect(setHold(project, 'job', 1, 'old', false, storage)).toBe(true);
  expect(loadHolds(project, 'job', storage)).toEqual({ ok: true, holds: new Map([[1, 'new']]) });
  expect(setHold(project, 'job', 1, 'new', false, storage)).toBe(true);
  expect(loadHolds(project, 'job', storage)).toEqual(empty);
  expect(storage.getItem(key)).toBe('{"v":1,"jobs":{}}');
});

it('loads missing project data and missing jobs as empty without writing', () => {
  const storage = holdStorage();
  expect(loadHolds(project, 'job', storage)).toEqual(empty);
  expect(storage.setItem).not.toHaveBeenCalled();
  setHold(project, 'other', 0, 'a', true, storage);
  storage.setItem.mockClear();
  expect(loadHolds(project, 'job', storage)).toEqual(empty);
  expect(pruneHolds(project, 'job', new Set(), storage)).toBe(true);
  expect(storage.setItem).not.toHaveBeenCalled();
});

it('prunes only the requested job and leaves its eligible ordinals and sibling jobs intact', () => {
  const storage = holdStorage();
  setHold(project, 'job', 0, 'a', true, storage);
  setHold(project, 'other', 0, 'c', true, storage);
  setHold(project, 'job', 1, 'b', true, storage);
  expect(pruneHolds(project, 'job', new Set([1]), storage)).toBe(true);
  expect(loadHolds(project, 'job', storage)).toEqual({ ok: true, holds: new Map([[1, 'b']]) });
  expect(loadHolds(project, 'other', storage)).toEqual({ ok: true, holds: new Map([[0, 'c']]) });
});

it('evicts the least recently changed job when a project exceeds 20 jobs', () => {
  const storage = holdStorage();
  for (let i = 0; i < 20; i++) setHold(project, `job-${i}`, 0, 'a', true, storage);
  setHold(project, 'job-0', 1, 'b', true, storage);
  setHold(project, 'job-new', 0, 'a', true, storage);
  const saved = JSON.parse(storage.getItem(key) ?? 'null');
  expect(Object.keys(saved.jobs)).toHaveLength(20);
  expect(loadHolds(project, 'job-1', storage)).toEqual(empty);
  expect(loadHolds(project, 'job-0', storage)).toEqual({ ok: true, holds: new Map([[0, 'a'], [1, 'b']]) });
  expect(loadHolds(project, 'job-new', storage)).toEqual({ ok: true, holds: new Map([[0, 'a']]) });
});

it('retains the newly written job when job keys are integer strings', () => {
  const storage = holdStorage();
  for (let i = 10; i < 30; i++) setHold(project, String(i), 0, 'a', true, storage);
  setHold(project, '1', 0, 'b', true, storage);
  expect(loadHolds(project, '1', storage)).toEqual({ ok: true, holds: new Map([[0, 'b']]) });
  expect(loadHolds(project, '10', storage)).toEqual(empty);
});

it.each([
  '{',
  'null',
  '[1, {}]',
  '{"v":1,"jobs":[]}',
  '{"v":2,"jobs":{}}',
  '{"v":1,"jobs":{},"other":1}',
  '{"v":1,"jobs":{"":[]}}',
  '{"v":1,"jobs":{"job":{}}}',
  '{"v":1,"jobs":{"job":[{"ordinal":-1,"documentRefId":"a"}]}}',
  '{"v":1,"jobs":{"job":[{"ordinal":0.5,"documentRefId":"a"}]}}',
  '{"v":1,"jobs":{"job":[{"ordinal":9007199254740992,"documentRefId":"a"}]}}',
  '{"v":1,"jobs":{"job":[{"ordinal":0,"documentRefId":4}]}}',
  '{"v":1,"jobs":{"job":[{"ordinal":0,"documentRefId":" "}]}}',
  '{"v":1,"jobs":{"job":[{"ordinal":0,"documentRefId":"a","filename":"a.jpg"}]}}',
  '{"v":1,"jobs":{"job":[{"ordinal":0,"documentRefId":"a"},{"ordinal":0,"documentRefId":"b"}]}}',
  '{"v":1,"jobs":{"other":false}}',
  JSON.stringify({ v: 1, jobs: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`job-${i}`, []])) }),
])('rejects invalid stored values without overwriting them (%s)', invalid => {
  const storage = holdStorage();
  storage.setItem(key, invalid);
  storage.setItem.mockClear();
  expect(loadHolds(project, 'job', storage)).toEqual({ ok: false });
  expect(setHold(project, 'job', 0, 'a', true, storage)).toBe(false);
  expect(pruneHolds(project, 'job', new Set(), storage)).toBe(false);
  expect(storage.setItem).not.toHaveBeenCalled();
});

it('handles denied storage access, reads, serialization and writes', () => {
  const getter = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('denied'); });
  try {
    expect(loadHolds(project, 'job')).toEqual({ ok: false });
    expect(setHold(project, 'job', 0, 'a', true)).toBe(false);
    expect(pruneHolds(project, 'job', new Set())).toBe(false);
  } finally {
    getter.mockRestore();
  }
  const storage = holdStorage();
  storage.getItem.mockImplementationOnce(() => { throw new Error('unreadable'); });
  expect(loadHolds(project, 'job', storage)).toEqual({ ok: false });
  const stringify = vi.spyOn(JSON, 'stringify').mockImplementationOnce(() => { throw new Error('serialization failed'); });
  try {
    expect(setHold(project, 'job', 0, 'a', true, storage)).toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();
  } finally {
    stringify.mockRestore();
  }
  storage.setItem.mockImplementationOnce(() => { throw new Error('quota'); });
  expect(setHold(project, 'job', 0, 'a', true, storage)).toBe(false);
});

it('scopes keys by project ID and creation time and stores only document identity', () => {
  const storage = holdStorage();
  const photo = { ...project, name: 'Private Project', pixels: [255] };
  setHold(photo, 'job', 0, 'a', true, storage);
  expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(key, '{"v":1,"jobs":{"job":[{"ordinal":0,"documentRefId":"a"}]}}');
  expect(loadHolds({ ...project, id: 'q' }, 'job', storage)).toEqual(empty);
  expect(loadHolds({ ...project, createdAt: 11 }, 'job', storage)).toEqual(empty);
});

it('handles prototype-shaped job IDs without touching object properties', () => {
  const storage = holdStorage();
  expect(setHold(project, '__proto__', 0, 'a', true, storage)).toBe(true);
  expect(setHold(project, 'constructor', 1, 'b', true, storage)).toBe(true);
  expect(loadHolds(project, '__proto__', storage)).toEqual({ ok: true, holds: new Map([[0, 'a']]) });
  expect(loadHolds(project, 'constructor', storage)).toEqual({ ok: true, holds: new Map([[1, 'b']]) });
  expect(loadHolds(project, 'hasOwnProperty', storage)).toEqual(empty);
});

it('rejects invalid storage addresses and invalid writes', () => {
  const storage = holdStorage();
  expect(loadHolds({ ...project, createdAt: Number.NaN }, 'job', storage)).toEqual({ ok: false });
  expect(setHold({ ...project, id: '' }, 'job', 0, 'a', true, storage)).toBe(false);
  expect(setHold(project, '', 0, 'a', true, storage)).toBe(false);
  expect(setHold(project, 'job', -1, 'a', true, storage)).toBe(false);
  expect(setHold(project, 'job', 0, '', true, storage)).toBe(false);
  expect(storage.setItem).not.toHaveBeenCalled();
});

it('tells subscribers when a hold is saved or released, and not when nothing changed', () => {
  const storage = holdStorage();
  const listener = vi.fn();
  const unsubscribe = subscribeHolds(listener);
  setHold(project, 'job', 1, 'a', true, storage);
  expect(listener).toHaveBeenCalledTimes(1);
  setHold(project, 'job', 1, 'a', true, storage);
  expect(listener).toHaveBeenCalledTimes(1);
  pruneHolds(project, 'job', new Set(), storage);
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();
  setHold(project, 'job', 1, 'a', true, storage);
  expect(listener).toHaveBeenCalledTimes(2);
});

it('a Hold that keeps others never pushes out another run when the list is full', () => {
  const storage = holdStorage();
  for (let index = 0; index < 20; index++) expect(setHold(project, `job-${index}`, 0, `photo-${index}`, true, storage)).toBe(true);
  const before = storage.getItem(key);
  expect(holdsHaveRoomFor(project, 'new-job', storage)).toBe(false);
  expect(addHoldKeepingOthers(project, 'new-job', 3, 'photo-new', storage)).toBe(false);
  expect(storage.getItem(key)).toBe(before);
  for (let index = 0; index < 20; index++) expect(loadHolds(project, `job-${index}`, storage)).toEqual({ ok: true, holds: new Map([[0, `photo-${index}`]]) });
  // A run already on the list has room: its Holds take no new slot.
  expect(holdsHaveRoomFor(project, 'job-0', storage)).toBe(true);
  expect(addHoldKeepingOthers(project, 'job-0', 4, 'photo-4', storage)).toBe(true);
  expect(loadHolds(project, 'job-1', storage)).toEqual({ ok: true, holds: new Map([[0, 'photo-1']]) });
});

it('a Hold that keeps others is saved while the list has room', () => {
  const storage = holdStorage();
  expect(holdsHaveRoomFor(project, 'job', storage)).toBe(true);
  expect(addHoldKeepingOthers(project, 'job', 2, 'photo-2', storage)).toBe(true);
  expect(addHoldKeepingOthers(project, 'job', 2, 'photo-2', storage)).toBe(true);
  expect(loadHolds(project, 'job', storage)).toEqual({ ok: true, holds: new Map([[2, 'photo-2']]) });
});

// A refused write reports failure and leaves the stored Holds and set-asides as they were.
function dataStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

it('setHold(..., false) leaves holds unchanged when asides storage is unreadable and it returns false', () => {
  const store = dataStorage();
  expect(setAsideHold(project, 'job-1', 0, 'photo-0', true, store)).toBe(true);

  // Corrupt only the asides key while leaving holds valid.
  const asideKey = [...store.data.keys()].find(k => k.includes('.asides.'))!;
  store.data.set(asideKey, '{corrupt');

  expect(setHold(project, 'job-1', 0, 'photo-0', false, store)).toBe(false);
  // Since setHold reported failure, the Hold must not have been silently deleted.
  expect(loadHolds(project, 'job-1', store)).toEqual({ ok: true, holds: new Map([[0, 'photo-0']]) });
});

it('setHold(..., false) rolls back holds when writing asides throws', () => {
  const backing = new Map<string, string>();
  let failAsidesWrite = false;
  const store = {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (failAsidesWrite && key.includes('.asides.')) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      backing.set(key, value);
    },
  };
  expect(setAsideHold(project, 'job-1', 0, 'photo-0', true, store)).toBe(true);
  failAsidesWrite = true;
  expect(setHold(project, 'job-1', 0, 'photo-0', false, store)).toBe(false);
  expect(loadHolds(project, 'job-1', store)).toEqual({ ok: true, holds: new Map([[0, 'photo-0']]) });
});

it('rolls back the asides entry when setAsideHold fails because holds storage throws', () => {
  const backing = new Map<string, string>();
  const store = {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (key.includes('.holds.')) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      backing.set(key, value);
    },
  };
  expect(setAsideHold(project, 'job-1', 0, 'photo-0', true, store)).toBe(false);
  const loaded = loadHoldsWithAsides(project, 'job-1', () => 'photo-0', store);
  expect(loaded).toEqual({ ok: true, holds: new Map() });
});
