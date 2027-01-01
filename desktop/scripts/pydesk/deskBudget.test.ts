import { describe, expect, it } from 'vitest';
import { deskBudgetBytes, folderDesks, folderLimitMb, macMemoryOf, mayLoadModel, mayStartWish, mayTrySideBySide, nextPressure, readMacMemory, reserveBytes, WISH_LIMIT_MB, type DeskLevel, type PressureLevel, type PressureState, type RunningDesk } from './deskBudget';

const MB = 2 ** 20, GB = 2 ** 30, MP = 1e6;
const mac = (total: number, free: number, level: DeskLevel = 'normal') => ({ level, totalBytes: total * GB, freeBytes: free * GB });
const desk = (budget: number, held: number, isWish = false): RunningDesk => ({ budgetBytes: budget * GB, heldBytes: held * GB, isWish });

describe('how many desks a folder run has', () => {
  // Memory of the Mac, how much of it is free, its fast cores; then the desks at 12, 24 and 45 megapixels.
  it.each([
    [8, 2, 4, [1, 1, 1]], [8, 4, 4, [1, 1, 1]], [8, 6, 4, [1, 1, 1]],
    [16, 8, 4, [1, 1, 1]], [16, 12, 4, [2, 1, 1]],
    [32, 16, 8, [3, 1, 1]], [32, 24, 8, [4, 3, 2]],
    [96, 48, 10, [4, 4, 4]], [96, 24, 10, [1, 1, 1]], [96, 4, 10, [1, 1, 1]],
  ])('%i GB with %i free and %i fast cores', (total, free, fastCores, desks) => {
    const many = (level: DeskLevel) => [12, 24, 45].map((size) => folderDesks({ ...mac(total, free, level), fastCores, budgetBytes: deskBudgetBytes(size * MP), running: [] }));
    expect(many('normal')).toEqual(desks);
    expect(many('warning')).toEqual([1, 1, 1]);
    expect(many('easing')).toEqual([0, 0, 0]);
    expect(many('critical')).toEqual([0, 0, 0]);
  });

  const many = (free: number, running: readonly RunningDesk[], budget = 2, waitingWishes: readonly number[] = [], level?: DeskLevel) =>
    folderDesks({ ...mac(32, free, level), fastCores: 8, budgetBytes: budget * GB, running, waitingWishes: waitingWishes.map((size) => size * GB) });
  it('counts what running desks will still take, and what one took beyond its budget', () => {
    expect(many(14, [])).toBe(3);
    expect(many(11.5, [desk(2, 1.5), desk(2, 1)])).toBe(3);
    expect(many(10, [desk(2, 5)])).toBe(2);
  });
  it('goes down when a later photo takes more than the first ones did', () => {
    const after = (...peaks: readonly number[]) => many(16, [], deskBudgetBytes(12 * MP, peaks.map((peak) => ({ bytes: peak * GB, pixels: 12 * MP }))) / GB);
    expect([after(1), after(1, 2), after(1, 2, 4)]).toEqual([4, 3, 1]);
    expect(many(10, [desk(1, 1), desk(1, 1), desk(1, 1)], 3)).toBe(1);
  });
  it('leaves the place to a single wish, by the size of that wish', () => {
    expect([many(14, [], 2, [2]), many(14, [], 2, [5]), many(12, [desk(2, 2, true)], 2)]).toEqual([2, 0, 2]);
    expect([many(30, [], 2, [2], 'warning'), many(30, [desk(2, 2, true)], 2, [], 'warning'), many(30, [], 2, [2, 2, 2, 2])]).toEqual([0, 0, 0]);
  });
});

it('counts a desk by the guess or the first peaks, never as less than an empty one', () => {
  expect(deskBudgetBytes(12 * MP)).toBeGreaterThan(2445 * MB);
  expect(deskBudgetBytes(24 * MP, [{ bytes: GB, pixels: 24 * MP }, { bytes: 2 * GB, pixels: 24 * MP }])).toBe(2.6 * GB);
  expect(deskBudgetBytes(24 * MP, [{ bytes: GB, pixels: 12 * MP }])).toBeCloseTo(1.3 * (GB + 170 * 12 * MP), 0);
  expect(deskBudgetBytes(12 * MP, [{ bytes: 30 * MB, pixels: 12 * MP }])).toBe(0.5 * GB);
  expect([0, NaN, -1].map((bytes) => deskBudgetBytes(12 * MP, [{ bytes, pixels: 12 * MP }]))).toEqual(Array(3).fill(deskBudgetBytes(12 * MP)));
  expect([null, 0, NaN, 200 * MP].map((pixels) => deskBudgetBytes(pixels))).toEqual(Array(4).fill(6000 * MB));
  expect([8, 16, 32, 96].map((total) => reserveBytes(total * GB) / GB)).toEqual([4, 4, 8, 24]);
});

it('gives a number of desks whatever it is handed', () => {
  const many = (budgetBytes: number, fastCores: number, free = 20) => folderDesks({ ...mac(32, free), budgetBytes, fastCores, running: [] });
  expect([many(0, 8), many(-5, 8), many(NaN, 8), many(2 * GB, 0), many(2 * GB, NaN), many(2 * GB, 8, NaN)]).toEqual([4, 4, 2, 1, 1, 1]);
});

it('stops no desk for the guess: a wish has the whole limit, and so has a folder where the memory is there', () => {
  const limit = (total: number, free: number, size: number, peak?: number, running: readonly RunningDesk[] = []) =>
    folderLimitMb({ ...mac(total, free), budgetBytes: deskBudgetBytes(size * MP, peak === undefined ? [] : [{ bytes: peak * MB, pixels: size * MP }]), running });
  expect(WISH_LIMIT_MB).toBe(6000);
  expect([limit(32, 16, 12), limit(32, 16, 12, 30), limit(32, 16, 12, 0)]).toEqual([6000, 6000, 6000]);
  // Too little memory: twice the budget, never under 3000.
  expect([limit(8, 4, 12), limit(8, 4, 45), limit(8, 2, 12, 30), limit(8, 2, 12, 2000), limit(96, 4, 12, 0)]).toEqual([4914, 6000, 3000, 5200, 4914]);
  expect(limit(32, 16, 12, 1000, [desk(3, 0)])).toBe(5120);
});

it('runs two tries side by side only where both and the reserve are free', () => {
  const two = (free: number, level?: DeskLevel, running: readonly RunningDesk[] = []) => mayTrySideBySide({ ...mac(32, free, level), budgetBytes: 2 * GB, running });
  expect([two(12), two(11.9), two(12, 'normal', [desk(2, 1)]), two(30, 'warning'), two(30, 'critical')]).toEqual([true, false, false, false, false]);
});

describe('whether a single wish may start', () => {
  const may = (total: number, free: number, running: readonly RunningDesk[] = [], level?: DeskLevel, size = 12) => mayStartWish({ ...mac(total, free, level), budgetBytes: deskBudgetBytes(size * MP), running });
  it('only where its budget is free beside what the running ones will take', () => {
    const started = (total: number, free: number): number => { const running: RunningDesk[] = []; while (running.length < 50 && may(total, free, running)) running.push(desk(2.4, 0, true)); return running.length; };
    expect([started(8, 4), started(16, 12), started(32, 16), started(96, 48), started(96, 4)]).toEqual([1, 3, 3, 4, 1]);
  });
  it('alone also on a small or full Mac, and under any pressure that is not critical', () => {
    expect([may(8, 1, [], 'normal', 45), may(96, 4), may(16, 8, [], 'warning'), may(16, 8, [], 'easing'), may(16, 8, [], 'critical')]).toEqual([true, true, true, true, false]);
    expect([may(96, 90, [desk(1, 1)], 'warning'), may(96, 90, [desk(1, 1)], 'easing')]).toEqual([false, false]);
  });
});

it('loads large models one at a time, unless twice the size is free', () => {
  const may = (total: number, free: number, size: number, largeLoaded: number, level?: DeskLevel) => mayLoadModel({ ...mac(total, free, level), modelBytes: size * GB, largeLoaded });
  expect([may(16, 1, 2, 0), may(16, 3.9, 2, 1), may(16, 4, 2, 1), may(16, 1, 0.5, 1)]).toEqual(['load', 'wait', 'load', 'load']);
  expect([may(16, 8, 2, 0, 'warning'), may(16, 8, 2, 1, 'warning'), may(16, 8, 2, 0, 'critical'), may(16, 8, 0.5, 0, 'critical')]).toEqual(['load', 'wait', 'older', 'load']);
  expect([may(7.9, 7, 0.5, 0), may(8, 1, 0.5, 0)]).toEqual(['older', 'load']);
});

describe('how pressure is left', () => {
  const levels = (reads: readonly (readonly [number, PressureLevel])[]): DeskLevel[] => {
    let state: PressureState | null = null;
    return reads.map(([second, read]) => (state = nextPressure(state, read, second * 1000)).level);
  };
  /** One reading every two seconds, the given ones over and over. */
  const every = (from: number, to: number, ...reads: readonly PressureLevel[]) => Array.from({ length: (to - from) / 2 + 1 }, (_, i) => [from + 2 * i, reads[i % reads.length]!] as const);

  it('tightens at once and is normal after twenty normal seconds in a row', () => {
    expect(levels([[0, 'normal'], [2, 'warning'], [4, 'critical'], [6, 'warning']])).toEqual(['normal', 'warning', 'critical', 'critical']);
    expect(levels([[0, 'critical'], ...every(2, 22, 'normal')]).slice(-2)).toEqual(['critical', 'normal']);
    expect(levels([[0, 'warning'], ...every(2, 22, 'normal')]).slice(-2)).toEqual(['warning', 'normal']);
  });
  it('eases after critical when a warning stays, and the folder waits for normal', () => {
    const hour = levels([[0, 'critical'], ...every(2, 3600, 'warning')]);
    expect([hour[10], hour[11], hour.at(-1)]).toEqual(['critical', 'easing', 'easing']);
    expect(levels([[0, 'critical'], ...every(2, 40, 'warning'), ...every(42, 62, 'normal')]).slice(-2)).toEqual(['easing', 'normal']);
    expect(levels([[0, 'critical'], ...every(2, 40, 'warning'), [42, 'critical']]).at(-1)).toBe('critical');
  });
  it('stays where it is while the level flickers', () => {
    const settled = (...reads: readonly PressureLevel[]) => [...new Set(levels(every(0, 600, ...reads)).slice(30))];
    expect([settled('warning', 'normal'), settled('critical', 'normal'), settled('critical', 'warning')]).toEqual([['warning'], ['critical'], ['critical']]);
    expect(levels([[0, 'critical'], ...every(2, 600, 'warning', 'normal')]).at(-1)).toBe('easing');
  });
  it('does not count the time that the Mac slept', () => {
    expect(levels([[0, 'warning'], [2, 'normal'], [3602, 'normal']]).at(-1)).toBe('warning');
    expect(levels([[0, 'critical'], [2, 'warning'], [3602, 'warning']]).at(-1)).toBe('critical');
  });
});

describe('what macOS says', () => {
  const said = (level: string) => `kern.memorystatus_vm_pressure_level: ${level}\nvm.pagesize: 16384\nvm.page_free_count: 100000\nvm.page_pageable_external_count: 50000\nvm.page_purgeable_count: 5000\nhw.perflevel0.physicalcpu: 6\nhw.physicalcpu: 10\n`;
  it('is read as a level, free bytes and fast cores', () => {
    expect(macMemoryOf(said('1'), 16 * GB)).toEqual({ ...mac(16, 0), freeBytes: 155000 * 16384, fastCores: 6, isRead: true });
    expect([macMemoryOf(said('2'), GB).level, macMemoryOf(said('4'), GB).level]).toEqual(['warning', 'critical']);
    expect(macMemoryOf(said('1').replace(/hw\.perflevel0.*\n/u, ''), GB)).toMatchObject({ fastCores: 10, isRead: true });
  });
  it('is never normal where it cannot be read', async () => {
    expect([said('3'), said(''), said('1').replace('vm.page_free', 'vm.other'), ''].map((text) => macMemoryOf(text, GB))).toEqual(Array(4).fill(expect.objectContaining({ level: 'warning', isRead: false })));
    expect(macMemoryOf('kern.memorystatus_vm_pressure_level: 4\n', GB)).toMatchObject({ level: 'critical', freeBytes: 0, isRead: false });
    expect(await readMacMemory('/nowhere/sysctl')).toMatchObject({ level: 'warning', freeBytes: 0, isRead: false });
  });
  it.skipIf(process.platform !== 'darwin')('can be read on this Mac', async () => {
    const { freeBytes, isRead, totalBytes } = await readMacMemory();
    expect(isRead).toBe(true);
    expect(freeBytes).toBeGreaterThan(0);
    expect(freeBytes).toBeLessThan(totalBytes);
  });
});
