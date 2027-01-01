import { describe, expect, it } from 'vitest';
import { deskBudgetBytes, deskLimitMb, folderDesks, macMemoryOf, mayLoadModel, mayStartWish, mayTrySideBySide, nextPressure, readMacMemory, reserveBytes, type PressureLevel, type PressureState } from './deskBudget';

const GB = 2 ** 30, MP = 1e6;
const mac = (total: number, free: number, level: PressureLevel = 'normal') => ({ level, totalBytes: total * GB, freeBytes: free * GB });

describe('how many desks a folder run has', () => {
  // Memory of the Mac, how much of it is free, its fast cores; then the desks at 12, 24 and 45 megapixels.
  it.each([
    [8, 4, 4, [1, 1, 1]], [8, 6, 4, [1, 1, 1]],
    [16, 8, 4, [2, 1, 1]], [16, 12, 4, [2, 2, 1]],
    [32, 16, 8, [4, 3, 1]], [32, 24, 8, [4, 4, 3]],
    [96, 48, 10, [4, 4, 4]], [96, 24, 10, [1, 1, 1]],
  ])('%i GB with %i free and %i fast cores', (total, free, fastCores, desks) => {
    const many = (level: PressureLevel) => [12, 24, 45].map((size) => folderDesks({ ...mac(total, free, level), fastCores, budgetBytes: deskBudgetBytes(size * MP) }));
    expect(many('normal')).toEqual(desks);
    expect(many('warning')).toEqual([1, 1, 1]);
    expect(many('critical')).toEqual([0, 0, 0]);
  });

  it('counts the desks that run already, and gives a place to a single wish', () => {
    const ask = { fastCores: 8, budgetBytes: 2 * GB };
    expect(folderDesks({ ...mac(32, 14), ...ask })).toBe(3);
    expect(folderDesks({ ...mac(32, 9), ...ask, heldBytes: 5 * GB })).toBe(3);
    expect(folderDesks({ ...mac(32, 14), ...ask, wishes: 1 })).toBe(2);
    expect(folderDesks({ ...mac(32, 14, 'warning'), ...ask, wishes: 1 })).toBe(0);
  });
});

it('takes the peaks of the first photos in place of the guess, raised to the size of the largest photo', () => {
  expect(deskBudgetBytes(24 * MP) / GB).toBeCloseTo(2.51, 2);
  expect(deskBudgetBytes(24 * MP, [{ bytes: GB, pixels: 24 * MP }, { bytes: 2 * GB, pixels: 24 * MP }])).toBe(2.6 * GB);
  expect(deskBudgetBytes(24 * MP, [{ bytes: GB, pixels: 12 * MP }])).toBeCloseTo(1.3 * (GB + 90 * 12 * MP), 0);
  expect([12, 45, 100].map((size) => deskLimitMb(deskBudgetBytes(size * MP)))).toEqual([1541, 4374, 6000]);
  expect(deskLimitMb(deskBudgetBytes(null))).toBe(6000);
  expect([8, 16, 32, 96].map((total) => reserveBytes(total * GB) / GB)).toEqual([4, 4, 8, 24]);
});

it('runs two tries side by side only where both and the reserve are free', () => {
  const two = (free: number, level?: PressureLevel) => mayTrySideBySide({ ...mac(32, free, level), budgetBytes: 2 * GB });
  expect([two(12), two(11.9), two(30, 'warning'), two(30, 'critical')]).toEqual([true, false, false, false]);
});

it('starts a single wish under a warning only when no other desk runs, and none when it is critical', () => {
  expect([mayStartWish('normal', 4), mayStartWish('warning', 0), mayStartWish('warning', 1), mayStartWish('critical', 0)]).toEqual([true, true, false, false]);
});

it('loads large models one at a time, unless twice the size is free', () => {
  const may = (total: number, free: number, size: number, largeLoaded: number, level?: PressureLevel) => mayLoadModel({ ...mac(total, free, level), modelBytes: size * GB, largeLoaded });
  expect([may(16, 1, 2, 0), may(16, 3.9, 2, 1), may(16, 4, 2, 1), may(16, 1, 0.5, 1)]).toEqual(['load', 'wait', 'load', 'load']);
  expect([may(16, 8, 2, 0, 'warning'), may(16, 8, 2, 1, 'warning'), may(16, 8, 2, 0, 'critical'), may(16, 8, 0.5, 0, 'critical')]).toEqual(['load', 'wait', 'older', 'load']);
  expect([may(7.9, 7, 0.5, 0), may(8, 1, 0.5, 0)]).toEqual(['older', 'load']);
});

it('tightens at once and goes on only after twenty normal seconds in a row', () => {
  const levels = (reads: readonly (readonly [number, PressureLevel])[]): PressureLevel[] => {
    let state: PressureState | null = null;
    return reads.map(([second, read]) => (state = nextPressure(state, read, second * 1000)).level);
  };
  const calm = (from: number, to: number) => Array.from({ length: (to - from) / 2 + 1 }, (_, i) => [from + 2 * i, 'normal'] as const);
  expect(levels([[0, 'normal'], [2, 'warning'], [4, 'critical'], [6, 'warning']])).toEqual(['normal', 'warning', 'critical', 'critical']);
  expect(levels([[0, 'critical'], ...calm(2, 22)]).slice(-2)).toEqual(['critical', 'normal']);
  expect(levels([[0, 'critical'], ...calm(2, 20), [22, 'warning'], ...calm(24, 42)]).at(-1)).toBe('critical');
  // The Mac slept: the hour between two readings is no hour of normal pressure.
  expect(levels([[0, 'warning'], [2, 'normal'], [3602, 'normal']]).at(-1)).toBe('warning');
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
