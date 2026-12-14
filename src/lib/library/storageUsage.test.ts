import { afterEach, describe, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

import {
  browserStoragePersisted,
  estimateBrowserStorage,
  LIBRARY_STORAGE_COPY,
  requestBrowserStoragePersistence,
  storageMeterMeta,
} from './storageUsage';

const desktopHost = Object.freeze({
  ...webPlatformHost,
  memory: Object.freeze({ limits: () => Promise.resolve({ totalBytes: 1, jsHeapBytes: 1 }) }),
}) as unknown as PlatformHost;

afterEach(() => {
  vi.unstubAllGlobals();
  installPlatformHost(webPlatformHost);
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

describe('LIBRARY_STORAGE_COPY and storageMeterMeta across platforms', () => {
  it('keeps browser wording on the web', () => {
    installPlatformHost(webPlatformHost);
    expect(LIBRARY_STORAGE_COPY.keepTooltip).toBe(
      'Keep on This Device: ask this browser not to clear your projects when space runs low',
    );
    expect(LIBRARY_STORAGE_COPY.keepDescription).toBe(
      'Ask this browser not to clear your projects when space runs low',
    );
    expect(LIBRARY_STORAGE_COPY.bestEffort).toContain('saved in this browser on this device');
    expect(LIBRARY_STORAGE_COPY.persisted).toContain('This browser has agreed to keep that storage');
    expect(LIBRARY_STORAGE_COPY.dockFragment).toBe(
      ' — named collections of documents, saved in this browser',
    );
    expect(LIBRARY_STORAGE_COPY.keepGranted).toBe('This browser will keep your projects.');
    expect(LIBRARY_STORAGE_COPY.keepRefused).toContain('This browser did not grant persistent storage.');
    expect(storageMeterMeta(500, 1000).ariaLabel).toBe(
      'GIMPshop browser storage, 500 B of 1000 B (50%)',
    );
  });

  it('says projects are stored on this Mac on desktop, with no browser words', () => {
    installPlatformHost(desktopHost);
    expect(LIBRARY_STORAGE_COPY.keepTooltip).toBe(
      'Keep on This Device: projects are stored on this Mac',
    );
    expect(LIBRARY_STORAGE_COPY.keepDescription).toBe('Projects are stored on this Mac');
    expect(LIBRARY_STORAGE_COPY.bestEffort).toBe(
      'Projects are named collections of your documents, stored on this Mac.',
    );
    expect(LIBRARY_STORAGE_COPY.persisted).toBe(
      'Projects are named collections of your documents, stored on this Mac.',
    );
    expect(LIBRARY_STORAGE_COPY.dockFragment).toBe(
      ' — named collections of documents, stored on this Mac',
    );
    expect(LIBRARY_STORAGE_COPY.keepGranted).toBe('Your projects are stored on this Mac.');
    expect(LIBRARY_STORAGE_COPY.keepRefused).toBe(
      'Could not update storage persistence. Your projects are still stored on this Mac.',
    );
    const meter = storageMeterMeta(500, 1000);
    expect(meter.ariaLabel).toBe('Saved on this Mac, 500 B of 1000 B (50%)');

    const allDesktopCopy = [
      LIBRARY_STORAGE_COPY.bestEffort,
      LIBRARY_STORAGE_COPY.persisted,
      LIBRARY_STORAGE_COPY.dockFragment,
      LIBRARY_STORAGE_COPY.keepLabel,
      LIBRARY_STORAGE_COPY.keepDescription,
      LIBRARY_STORAGE_COPY.keepTooltip,
      LIBRARY_STORAGE_COPY.keepGranted,
      LIBRARY_STORAGE_COPY.keepRefused,
      meter.ariaLabel,
    ];
    for (const line of allDesktopCopy) {
      expect(line, line).not.toMatch(/browser/iu);
    }
  });

  it('reads the host per use so switching back to web restores web copy', () => {
    installPlatformHost(desktopHost);
    expect(LIBRARY_STORAGE_COPY.keepTooltip).toBe(
      'Keep on This Device: projects are stored on this Mac',
    );
    installPlatformHost(webPlatformHost);
    expect(LIBRARY_STORAGE_COPY.keepTooltip).toBe(
      'Keep on This Device: ask this browser not to clear your projects when space runs low',
    );
  });
});
