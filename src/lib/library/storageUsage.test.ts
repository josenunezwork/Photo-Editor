import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  browserStoragePersisted,
  estimateBrowserStorage,
  requestBrowserStoragePersistence,
  storageMeterMeta,
} from './storageUsage';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('estimateBrowserStorage', () => {
  it('returns a clamped estimate when navigator.storage.estimate is supported', async () => {
    vi.stubGlobal('navigator', {
      storage: { estimate: () => Promise.resolve({ usage: 12_345, quota: 1_000_000 }) },
    });

    expect(await estimateBrowserStorage()).toEqual({ usageBytes: 12_345, quotaBytes: 1_000_000 });
  });

  it('clamps non-finite / missing reported values to zero', async () => {
    vi.stubGlobal('navigator', {
      storage: { estimate: () => Promise.resolve({ usage: undefined, quota: Number.NaN }) },
    });

    expect(await estimateBrowserStorage()).toEqual({ usageBytes: 0, quotaBytes: 0 });
  });

  it('returns null when the storage API is unsupported', async () => {
    vi.stubGlobal('navigator', {});
    expect(await estimateBrowserStorage()).toBeNull();

    vi.stubGlobal('navigator', { storage: {} });
    expect(await estimateBrowserStorage()).toBeNull();
  });

  it('returns null (never throws) when estimate() rejects', async () => {
    vi.stubGlobal('navigator', {
      storage: { estimate: () => Promise.reject(new Error('denied')) },
    });

    expect(await estimateBrowserStorage()).toBeNull();
  });
});

describe('browserStoragePersisted', () => {
  it('reports a persisted origin', async () => {
    vi.stubGlobal('navigator', { storage: { persisted: () => Promise.resolve(true) } });
    expect(await browserStoragePersisted()).toBe(true);
  });

  it('reports a best-effort origin the browser may clear', async () => {
    vi.stubGlobal('navigator', { storage: { persisted: () => Promise.resolve(false) } });
    expect(await browserStoragePersisted()).toBe(false);
  });

  it('returns null when the persistence API is unsupported', async () => {
    vi.stubGlobal('navigator', {});
    expect(await browserStoragePersisted()).toBeNull();

    vi.stubGlobal('navigator', { storage: {} });
    expect(await browserStoragePersisted()).toBeNull();
  });

  it('returns null (never throws) when persisted() rejects', async () => {
    vi.stubGlobal('navigator', {
      storage: { persisted: () => Promise.reject(new Error('denied')) },
    });

    expect(await browserStoragePersisted()).toBeNull();
  });

  it('never asks for persistence as a side effect of reading it', async () => {
    // Firefox prompts on `persist()`; a prompt raised by a passive read on hub
    // load would be worse than the sentence this gate exists to correct.
    const persist = vi.fn(() => Promise.resolve(true));
    vi.stubGlobal('navigator', { storage: { persisted: () => Promise.resolve(false), persist } });

    expect(await browserStoragePersisted()).toBe(false);
    expect(persist).not.toHaveBeenCalled();
  });
});

describe('requestBrowserStoragePersistence', () => {
  it('reports a granted request', async () => {
    vi.stubGlobal('navigator', { storage: { persist: () => Promise.resolve(true) } });
    expect(await requestBrowserStoragePersistence()).toBe(true);
  });

  it('reports a refused request', async () => {
    vi.stubGlobal('navigator', { storage: { persist: () => Promise.resolve(false) } });
    expect(await requestBrowserStoragePersistence()).toBe(false);
  });

  it('reports false when the persist API is unsupported', async () => {
    vi.stubGlobal('navigator', {});
    expect(await requestBrowserStoragePersistence()).toBe(false);

    vi.stubGlobal('navigator', { storage: {} });
    expect(await requestBrowserStoragePersistence()).toBe(false);
  });

  it('reports false (never throws) when persist() rejects', async () => {
    vi.stubGlobal('navigator', {
      storage: { persist: () => Promise.reject(new Error('denied')) },
    });

    expect(await requestBrowserStoragePersistence()).toBe(false);
  });
});

describe('storageMeterMeta', () => {
  it('computes a rounded, clamped percentage and human labels', () => {
    const meta = storageMeterMeta(500, 1000);
    expect(meta.percent).toBe(50);
    expect(meta.percentLabel).toBe('50%');
    expect(meta.usageLabel).toBe('500 B');
    expect(meta.quotaLabel).toBe('1000 B');
    expect(meta.ariaLabel).toBe('GIMPshop browser storage, 500 B of 1000 B (50%)');
  });

  it('guards against a zero quota rather than dividing by zero', () => {
    const meta = storageMeterMeta(500, 0);
    expect(meta.percent).toBe(0);
    expect(meta.percentLabel).toBe('0%');
  });

  it('clamps an over-quota usage to 100 percent', () => {
    expect(storageMeterMeta(2000, 1000).percent).toBe(100);
  });
});
