import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { primeDeviceMemoryFromHost, readDeviceMemoryGb, resetDeviceMemoryForTests } from './deviceMemoryBudget';
import { installPlatformHost, webPlatformHost, type PlatformHost } from './host/platformHost';
import { resolveDeviceHistoryMemoryBudgetBytes } from '@/state/history';

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

function desktopHost(deviceMemoryBytes: number, heapLimitBytes = 4 * GIB): { host: PlatformHost; limits: ReturnType<typeof vi.fn> } {
  const limits = vi.fn(async () => ({ ok: true as const, value: { heapLimitBytes, deviceMemoryBytes } }));
  return { host: Object.freeze({ ...webPlatformHost, memory: Object.freeze({ limits }) }) as PlatformHost, limits };
}

function stubBrowser(deviceMemory: number | undefined, heapLimit: number | undefined, used = 0): void {
  vi.stubGlobal('navigator', deviceMemory === undefined ? {} : { deviceMemory });
  vi.stubGlobal('performance', heapLimit === undefined ? {} : { memory: { jsHeapSizeLimit: heapLimit, usedJSHeapSize: used } });
}

beforeEach(() => {
  resetDeviceMemoryForTests();
  installPlatformHost(webPlatformHost);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetDeviceMemoryForTests();
  installPlatformHost(webPlatformHost);
});

describe('readDeviceMemoryGb', () => {
  it('reads navigator.deviceMemory exactly on the web', async () => {
    for (const value of [0.5, 2, 4, 8, 32]) {
      stubBrowser(value, undefined);
      expect(readDeviceMemoryGb()).toBe(value);
    }
    for (const bad of [undefined, 0, -1, Number.NaN]) {
      stubBrowser(bad, undefined);
      expect(readDeviceMemoryGb()).toBeNull();
    }
    expect(await primeDeviceMemoryFromHost(webPlatformHost)).toBeNull();
    stubBrowser(8, undefined);
    expect(readDeviceMemoryGb()).toBe(8);
  });

  it('answers the host RAM once memory.limits has answered', async () => {
    stubBrowser(8, undefined);
    const { host, limits } = desktopHost(64 * GIB);
    installPlatformHost(host);
    expect(readDeviceMemoryGb()).toBe(8);
    expect(limits).toHaveBeenCalledTimes(1);
    await primeDeviceMemoryFromHost(host);
    expect(readDeviceMemoryGb()).toBe(64);
    readDeviceMemoryGb();
    expect(limits).toHaveBeenCalledTimes(1);
  });

  it('keeps the browser reading when the host refuses or throws', async () => {
    stubBrowser(8, undefined);
    const refusing = Object.freeze({ ...webPlatformHost, memory: Object.freeze({ limits: async () => ({ ok: false as const, code: 'unavailable' as const }) }) }) as PlatformHost;
    installPlatformHost(refusing);
    expect(await primeDeviceMemoryFromHost(refusing)).toBeNull();
    expect(readDeviceMemoryGb()).toBe(8);
    resetDeviceMemoryForTests();
    const throwing = Object.freeze({ ...webPlatformHost, memory: Object.freeze({ limits: async () => { throw new Error('gone'); } }) }) as PlatformHost;
    installPlatformHost(throwing);
    expect(await primeDeviceMemoryFromHost(throwing)).toBeNull();
    expect(readDeviceMemoryGb()).toBe(8);
  });
});

describe('history budget through the helper', () => {
  // Pinned from main as it was before the helper (navigator read inline in history.ts).
  const WEB_CASES: readonly [number | undefined, number | undefined, number][] = [
    [2, undefined, 512 * MIB],
    [4, undefined, 1 * GIB],
    [8, undefined, 2 * GIB],
    [undefined, undefined, 1 * GIB],
    [0.25, undefined, 256 * MIB],
    [8, 4 * GIB, 3 * GIB],
    [32, 4 * GIB, 3 * GIB],
    [16, 16 * GIB, 4 * GIB],
  ];

  it('is unchanged on the web', () => {
    for (const [deviceMemory, heapLimit, expected] of WEB_CASES) {
      stubBrowser(deviceMemory, heapLimit);
      expect(resolveDeviceHistoryMemoryBudgetBytes()).toBe(expected);
    }
  });

  it('scales with the host RAM on desktop where the browser reading is capped', async () => {
    // A renderer without a readable heap ceiling: the device reading alone sizes the budget.
    stubBrowser(2, undefined);
    expect(resolveDeviceHistoryMemoryBudgetBytes()).toBe(512 * MIB);
    const { host } = desktopHost(64 * GIB);
    installPlatformHost(host);
    await primeDeviceMemoryFromHost(host);
    expect(resolveDeviceHistoryMemoryBudgetBytes()).toBe(4 * GIB);
    // The 4 GiB maximum stays.
    const big = desktopHost(128 * GIB);
    resetDeviceMemoryForTests();
    installPlatformHost(big.host);
    await primeDeviceMemoryFromHost(big.host);
    expect(resolveDeviceHistoryMemoryBudgetBytes()).toBe(4 * GIB);
  });

  it('still honours explicit signals over the helper', async () => {
    const { host } = desktopHost(64 * GIB);
    installPlatformHost(host);
    await primeDeviceMemoryFromHost(host);
    expect(resolveDeviceHistoryMemoryBudgetBytes({ deviceMemoryGb: 2, jsHeapSizeLimitBytes: null })).toBe(512 * MIB);
  });
});
