import { afterEach, expect, it, vi } from 'vitest';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { inProjectTurn, newestProjectChange, projectChangeUndone, recordedWrite, retireProjectChange, takeUndoLimitNotice } from './projectChangeOrder';

afterEach(() => { vi.useRealTimers(); });

const change = (projectId: string, photos = 1, createdAt = 1): ProjectChange => ({ projectId, createdAt, field: 'rating',
  changes: Array.from({ length: photos }, (_, index) => ({ id: `p${index}`, before: null, after: 1 })) });
const record = async (...args: Parameters<typeof change>) =>
  (await recordedWrite(args[0], async () => null, () => change(...args))).change!;
const recordMany = async (count: number, ...args: Parameters<typeof change>) => {
  const made: ProjectChange[] = [];
  for (let index = 0; index < count; index += 1) made.push(await record(...args));
  return made;
};
/** What Undo can still take back, newest first; it empties the project's order. */
const takeAll = (projectId: string, createdAt = 1) => {
  const taken: ProjectChange[] = [];
  for (let next = newestProjectChange(projectId, createdAt); next; next = newestProjectChange(projectId, createdAt)) {
    taken.push(next);
    retireProjectChange(next);
  }
  return taken;
};

it('keeps the newest 100 changes of a project, whatever other projects hold, and says once that older ones are gone', async () => {
  const other = await record('cap-other');
  const all = await recordMany(101, 'cap');
  expect(takeAll('cap')).toEqual(all.slice(1).reverse());
  expect(projectChangeUndone(all[0]!)).toBe(false);
  expect(projectChangeUndone(all[1]!)).toBe(true);
  expect(takeUndoLimitNotice('cap', 2)).toBe(false);
  expect(takeUndoLimitNotice('cap', 1)).toBe(true);
  expect(takeUndoLimitNotice('cap', 1)).toBe(false);
  expect(takeAll('cap-other')).toEqual([other]);
  expect(takeUndoLimitNotice('cap-other', 1)).toBe(false);
});

it('makes the changed project give up its own oldest changes first once 100,000 photo values are held', async () => {
  const other = await record('memory-other', 5_000);
  const large = await recordMany(20, 'memory', 5_000);
  expect(newestProjectChange('memory-other', 1)).toBe(other);
  const huge = await record('memory', 99_000);
  expect(newestProjectChange('memory-other', 1)).toBeNull();
  expect(takeUndoLimitNotice('memory-other', 1)).toBe(true);
  expect(takeAll('memory')).toEqual([huge]);
  expect(large.some(projectChangeUndone)).toBe(false);
});

it('never drops the change just made, however large', async () => {
  await record('huge');
  const huge = await record('huge', 150_000);
  expect(takeAll('huge')).toEqual([huge]);
});

it('never offers a change to a project that replaced another under the same id, and drops the old ones on the next write', async () => {
  await record('replaced');
  expect(newestProjectChange('replaced', 2)).toBeNull();
  const second = await record('replaced', 1, 2);
  expect(newestProjectChange('replaced', 2)).toBe(second);
  expect(newestProjectChange('replaced', 1)).toBeNull();
  expect(takeUndoLimitNotice('replaced', 1)).toBe(false);
  takeAll('replaced', 2);
});

it('starts an undo only after every write asked for before it is in the order, and before every write asked for after it', async () => {
  let land!: () => void;
  const first = recordedWrite('turns', () => new Promise<void>(resolve => { land = resolve; }), () => change('turns'));
  const second = record('turns');
  let seen: ProjectChange | null = null;
  const undo = inProjectTurn('turns', async () => { seen = newestProjectChange('turns', 1); });
  const later = record('turns');
  const elsewhere = await record('turns-other');
  expect(seen).toBeNull();
  land();
  await undo;
  expect(seen).toBe(await second);
  expect(takeAll('turns')).toEqual([await later, await second, (await first).change]);
  expect(takeAll('turns-other')).toEqual([elsewhere]);
});

it('keeps a write asked for late behind the ones still waiting', async () => {
  let landFirst!: () => void, landThird!: () => void;
  const started: string[] = [];
  const turn = (name: string, done?: Promise<void>) => inProjectTurn('queue', async () => { started.push(name); await done; });
  const first = turn('first', new Promise(resolve => { landFirst = resolve; }));
  const second = turn('second');
  const third = turn('third', new Promise(resolve => { landThird = resolve; }));
  landFirst();
  await first;
  await second;
  const fourth = turn('fourth');
  await Promise.resolve();
  expect(started).toEqual(['first', 'second', 'third']);
  landThird();
  await third;
  await fourth;
  expect(started).toEqual(['first', 'second', 'third', 'fourth']);
});

it('goes on at once after a write that failed, and after five seconds past one that never settles', async () => {
  vi.useFakeTimers();
  const failed = recordedWrite('stuck', async () => { throw new Error('storage unavailable'); }, () => change('stuck'));
  await expect(failed).rejects.toThrow('storage unavailable');
  expect(newestProjectChange('stuck', 1)).toBeNull();
  let land!: () => void;
  const stuck = recordedWrite('stuck', () => new Promise<void>(resolve => { land = resolve; }), () => change('stuck'));
  const undo = vi.fn(async () => undefined);
  const waiting = inProjectTurn('stuck', undo);
  await vi.advanceTimersByTimeAsync(4_900);
  expect(undo).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  await waiting;
  expect(undo).toHaveBeenCalledOnce();
  await inProjectTurn('stuck', undo);
  expect(undo).toHaveBeenCalledTimes(2);
  land();
  const late = (await stuck).change!;
  expect(newestProjectChange('stuck', 1)).toBe(late);
  takeAll('stuck');
});
