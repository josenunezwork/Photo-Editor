import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { COPY_LATE_MS, COPY_LATEST_MS, COPY_REST_MS, createRecoveryCopySchedule, type UnstoredPhoto } from './recoveryCopySchedule';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
afterEach(() => vi.useRealTimers());

/** Photos as the app has them: what each shows now, and what its copy holds. */
function app({ writeMs = 500, works = (): boolean => true } = {}) {
  const shown = new Map<string, number>(), stored = new Map<string, number>(), late: string[][] = [], landedAt = new Map<string, number>();
  let front = '', busyUntil = 0;
  const schedule = createRecoveryCopySchedule({
    unstored: () => [...shown].filter(([id, state]) => stored.get(id) !== state).map(([tabId, state]): UnstoredPhoto => ({ tabId, state: [state], inFront: tabId === front })),
    deferMs: () => Math.max(0, busyUntil - Date.now()),
    write: async (ids) => {
      const done = new Set<string>();
      for (const id of ids) {
        const state = shown.get(id)!;
        await new Promise((resolve) => { setTimeout(resolve, writeMs); });
        if (works()) { stored.set(id, state); landedAt.set(id, Date.now()); done.add(id); }
      }
      return done;
    },
    tellLate: (ids) => { late.push([...ids]); },
  });
  const change = (id: string) => { front = id; shown.set(id, (shown.get(id) ?? 0) + 1); schedule.look(); };
  return { change, landedAt, late, schedule, shown, stored, hold: (ms: number) => { busyUntil = Date.now() + ms; } };
}

it('twenty photos changed one after the other each have their last change stored within five seconds', async () => {
  const { change, landedAt, shown, stored } = app();
  const changedAt = new Map<string, number>();
  for (let photo = 0; photo < 20; photo += 1) {
    change(`p${photo}`);
    changedAt.set(`p${photo}`, Date.now());
    await vi.advanceTimersByTimeAsync(800);
  }
  await vi.advanceTimersByTimeAsync(5000);
  expect(stored).toEqual(shown);
  for (const [id, at] of changedAt) expect(landedAt.get(id)! - at).toBeLessThanOrEqual(5000);
});

it('a photo changed without a pause is copied all the same, again and again', async () => {
  const { change, landedAt } = app();
  let longest = 0, last = Date.now();
  for (let edit = 0; edit < 100; edit += 1) {
    change('photo');
    await vi.advanceTimersByTimeAsync(COPY_REST_MS / 2);
    const landed = landedAt.get('photo') ?? last;
    longest = Math.max(longest, landed - last);
    last = landed;
  }
  expect(landedAt.size).toBe(1);
  expect(longest).toBeLessThanOrEqual(COPY_LATEST_MS + 1000);
});

it('waits for the end of a stroke, and hurries when the page is about to go', async () => {
  const { change, hold, schedule, stored } = app({ writeMs: 10 });
  change('photo');
  hold(4000);
  await vi.advanceTimersByTimeAsync(3900);
  expect(stored.size).toBe(0);
  await vi.advanceTimersByTimeAsync(200);
  expect(stored.get('photo')).toBe(1);
  change('photo');
  schedule.hurry();
  await vi.advanceTimersByTimeAsync(20);
  expect(stored.get('photo')).toBe(2);
});

it('tries a refused copy again by itself, says so meanwhile, and falls silent once it landed', async () => {
  let works = false;
  const { change, late, stored } = app({ writeMs: 10, works: () => works });
  change('photo');
  await vi.advanceTimersByTimeAsync(COPY_LATE_MS + 10_000);
  expect(late.at(-1)).toEqual(['photo']);
  works = true;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(stored.get('photo')).toBe(1);
  expect(late.at(-1)).toEqual([]);
});

it('says that a copy is late even while its write hangs', async () => {
  const { change, late } = app({ writeMs: 60_000 });
  change('photo');
  await vi.advanceTimersByTimeAsync(COPY_LATE_MS);
  expect(late.at(-1)).toEqual(['photo']);
});
